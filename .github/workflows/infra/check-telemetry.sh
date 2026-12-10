#!/usr/bin/env bash
# The Collector sends to stand-in-for-signoz.sh, which writes what it receives to a file. It started after site.yml,
# so the Collector has been retrying from its queue until now.
set -euo pipefail

received="$STAND_INS/signoz/received.jsonl"
marker="ci$RANDOM$RANDOM"
query="marker=$marker&apikey=REDACTED"

curl -fsS -o /dev/null http://127.0.0.1:13133/
curl -fsSk -o /dev/null --resolve bg.api.example.org:443:127.0.0.1 "https://bg.api.example.org/status?marker=$marker&apikey=secret"
# Nothing stands in for the OpenSearch cluster, so nginx answers 502, but traces the request.
curl -s -o /dev/null "http://127.0.0.1:9201/?marker=$marker"

# Each span or log record on a line, with its service and attributes flattened. The file may end mid-line.
records() {
  jq -c --arg kind "$1" '(.["resource" + $kind] // [])[]
    | (.resource.attributes | map({key, value: .value.stringValue}) | from_entries) as $resource
    | (if $kind == "Spans" then .scopeSpans[].spans[] else .scopeLogs[].logRecords[] end)
    | {service: $resource["service.name"], traceId, spanId, parentSpanId, body: .body.stringValue,
       attributes: (.attributes | map({key, value: (.value.stringValue // .value.intValue // .value.boolValue)}) | from_entries)}' \
    "$received" 2> /dev/null || true
}
first() {
  records "$1" | jq -c --arg query "$query" --arg marker "$marker" "select($2)" | head -n 1
}

for _ in {1..60}; do
  nginx_span=$(first Spans '.service == "nginx" and .attributes["http.target"] == "/status?" + $query')
  api_span=$(first Spans '.service == "oaworks.api" and .attributes["url.query"] == $query')
  opensearch_span=$(first Spans '.service == "nginx" and .attributes["http.target"] == "/?marker=" + $marker')
  nginx_log=$(first Logs '.service == "nginx" and .attributes["url.query"] == $query')
  api_log=$(first Logs '.service == "oaworks.api" and .body == "process started"')
  [ -n "$nginx_span" ] && [ -n "$api_span" ] && [ -n "$opensearch_span" ] && [ -n "$nginx_log" ] && [ -n "$api_log" ] && break
  sleep 3
done

for name in nginx_span api_span opensearch_span nginx_log api_log; do
  if [ -z "${!name}" ]; then
    echo "SigNoz's stand-in didn't receive $name for $marker. The Collector's log ends:" >&2
    sudo journalctl -u otelcol-contrib --no-pager -n 20 >&2
    exit 1
  fi
done

field() { jq -r "$2" <<< "$1"; }
# The API's span is a child of nginx's, and nginx's log line names nginx's trace.
test "$(field "$api_span" .traceId)" = "$(field "$nginx_span" .traceId)"
test "$(field "$api_span" .parentSpanId)" = "$(field "$nginx_span" .spanId)"
test "$(field "$nginx_log" .traceId)" = "$(field "$nginx_span" .traceId)"
test "$(field "$opensearch_span" '.attributes["oaworks.opensearch"]')" = true
grep -q '"system.cpu.time"' "$received"
grep -q '"nginx.requests"' "$received"
