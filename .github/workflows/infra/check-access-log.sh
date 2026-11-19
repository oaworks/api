#!/usr/bin/env bash
# The inventory makes 127.0.0.1 stand in for Cloudflare, so nginx takes the visitor's address from it, and not
# from 127.0.0.2.
set -euo pipefail

# Prints the response's X-Request-ID.
request() {
  curl -sk -o /dev/null -D - --resolve static.example.org:443:127.0.0.1 --interface "$1" \
    -H "CF-Connecting-IP: $2" "https://static.example.org/$3" | tr -d '\r' | sed -n 's/^x-request-id: //ip'
}

# nginx logs a request after answering it. Ubuntu 22.04's jq 1.6 takes --exit-status from the last line it reads,
# not the last it outputs, so this checks for output instead.
logged() {
  for _ in {1..50}; do
    line=$(sudo jq -c --arg path "/$1" 'select(."url.path" == $path)' /var/log/nginx/access.json.log || true)
    if [ -n "$line" ]; then
      echo "$line"; return
    fi
    sleep 0.1
  done
  echo "nginx didn't log /$1. The log ends:" >&2
  sudo tail -n 5 /var/log/nginx/access.json.log >&2
  return 1
}

id=$(request 127.0.0.1 192.0.2.1 'from-cloudflare?q=doi&apikey=secret')
request 127.0.0.2 192.0.2.2 from-elsewhere > /dev/null

logged from-cloudflare | jq -e --arg id "$id" '
  ."client.address" == "192.0.2.1" and ."url.query" == "q=doi&apikey=REDACTED" and ."nginx.request_id" == $id'
logged from-elsewhere | jq -e '."client.address" == "127.0.0.2"'
