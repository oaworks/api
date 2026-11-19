#!/usr/bin/env bash
# The inventory makes 127.0.0.1 stand in for Cloudflare, so nginx takes the visitor's address from it, and not
# from 127.0.0.2.
set -euo pipefail

request() {
  curl -sk -o /dev/null --resolve static.example.org:443:127.0.0.1 --interface "$1" \
    -H "CF-Connecting-IP: $2" "https://static.example.org/$3"
}

# nginx logs a request after answering it.
logged_address() {
  for _ in {1..50}; do
    if line=$(sudo grep -F "GET /$1 " /var/log/nginx/access.log); then
      echo "${line%% *}"; return
    fi
    sleep 0.1
  done
  echo "nginx didn't log /$1" >&2; return 1
}

request 127.0.0.1 192.0.2.1 from-cloudflare
request 127.0.0.2 192.0.2.2 from-elsewhere

test "$(logged_address from-cloudflare)" = 192.0.2.1
test "$(logged_address from-elsewhere)" = 127.0.0.2
