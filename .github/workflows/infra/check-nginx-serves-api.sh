#!/usr/bin/env bash
set -euo pipefail

curl -fsSk --resolve bg.api.example.org:443:127.0.0.1 https://bg.api.example.org/status | jq -e '.name == "Paradigm_b"'
curl -fsSk --resolve bg.api.example.org:443:127.0.0.1 -o /dev/null https://bg.api.example.org/client/oaworksLogin.min.js
curl -fsSk --resolve api.example.org:443:127.0.0.1 https://api.example.org/status | jq -e '.name == "Paradigm_b"'
test "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: bg.api.example.org' http://127.0.0.1/)" = 301
