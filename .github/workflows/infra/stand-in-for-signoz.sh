#!/usr/bin/env bash
# Stands in for SigNoz Cloud with a second Collector, the one site.yml installed, which takes data only with the
# ingestion key from the stand-in for 1Password, and writes it to a file. It serves Pebble's certificate for
# localhost, from the test CA that the runner trusts, so run it after stand-in-for-lets-encrypt.sh.
set -euo pipefail

d="$STAND_INS/signoz"
mkdir "$d"

cat > "$d/config.yaml" <<EOF
extensions:
  bearertokenauth:
    header: signoz-ingestion-key
    scheme: ""
    token: test-signoz-key
receivers:
  otlp:
    protocols:
      grpc:
        endpoint: 127.0.0.1:14317
        auth:
          authenticator: bearertokenauth
        tls:
          cert_file: $STAND_INS/pebble/localhost.pem
          key_file: $STAND_INS/pebble/localhost.key
exporters:
  file:
    path: $d/received.jsonl
service:
  extensions: [bearertokenauth]
  # The host's Collector reports its own metrics on the default port.
  telemetry:
    metrics:
      level: none
  pipelines:
    traces: {receivers: [otlp], exporters: [file]}
    metrics: {receivers: [otlp], exporters: [file]}
    logs: {receivers: [otlp], exporters: [file]}
EOF

setsid nohup otelcol-contrib --config="$d/config.yaml" > "$d/otelcol.out" 2>&1 &

for _ in {1..50}; do
  (: < /dev/tcp/127.0.0.1/14317) 2> /dev/null && exit 0
  sleep 0.1
done
cat "$d/otelcol.out" >&2
exit 1
