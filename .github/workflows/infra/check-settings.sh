#!/usr/bin/env bash
set -euo pipefail

worker=/home/oaw/api/worker/secrets
server=/home/oaw/api/server/secrets

sudo jq -e '.index.url == "https://worker:ci-worker-password@idx.example.org" and .encrypt == {"salt": "test-salt", "iv": "test-iv"} and .root == ["root@example.org"]' $worker/settings.json
sudo jq -e '.static.url == "https://static.example.org" and .log.logs == "routing+backend-logs@example.org"' $worker/settings.json
sudo jq -e '.apikey == "test-mail-key" and .domain == "mg.openaccessbutton.org" and .to == "sysadmin@example.org"' $worker/mail.json
sudo jq -e '.index.url == "http://localhost:9200" and .kv == "test-server-kv" and .pm2 == "/usr/bin/pm2" and .cron == false' $server/server.json
if sudo grep -rl 'op://' $worker $server; then exit 1; fi

curl -fsS http://localhost:4000/status | jq -e '.name == "Paradigm_b" and .kv == "test-server-kv" and .schedule == {}'
