#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"

settings=$(jq -s 'map(select(.secret == "SECRETS_SETTINGS")) | last | .value' "$STAND_INS/cloudflare.log")
jq -e '.index.url == "https://worker:ci-worker-password@idx.example.org"' <<< "$settings"
# The Worker and the server share the system token.
sudo grep -q "\"system\":\"$(jq -r .system <<< "$settings")\"" /home/oaw/api/server/dist/server.js

test "$(worker_uploads)" = 1
test "$(sudo cat /home/oaw/.worker-release)" = "$(running_release)"
sudo test ! -e /home/oaw/api/secrets/construct.json

# Nothing stands in for the cluster behind idx, so the Worker's login gets past nginx to a 502.
test "$(curl -sk --resolve idx.example.org:443:127.0.0.1 -o /dev/null -w '%{http_code}' -u worker:ci-worker-password https://idx.example.org/)" = 502
