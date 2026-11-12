#!/usr/bin/env bash
set -euo pipefail

login="Basic $(printf doadmin:test-doadmin-password | base64)"
curl -fsS http://127.0.0.1:9201/_cat/indices \
  | jq -e --arg login "$login" '.received.authorization == $login and .received.host == "opensearch.localhost"'

idx() { curl -sk --resolve idx.example.org:443:127.0.0.1 "$@" https://idx.example.org/_cluster/health; }
test "$(idx -o /dev/null -w '%{http_code}')" = 401
test "$(idx -o /dev/null -w '%{http_code}' -u ci:wrong-password)" = 401
idx -f -u ci:test-index-password | jq -e --arg login "$login" '.received.authorization == $login'
idx -f -u ci2:test-index-password-2 > /dev/null
test "$(idx -o /dev/null -w '%{http_code}' -u ci2:test-index-password)" = 401

test "$(sudo cut -d: -f1 /etc/nginx/htpasswd | paste -sd,)" = ci,ci2,worker
sudo awk -F: '$2 !~ /^\$6\$/ { exit 1 }' /etc/nginx/htpasswd
if sudo grep -E 'test-index-password|ci-worker-password' /etc/nginx/htpasswd; then exit 1; fi
