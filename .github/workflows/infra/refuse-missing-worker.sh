#!/usr/bin/env bash
# Run after plan-with-check-mode.sh, whose new version is still to be deployed.
set -euo pipefail
source "$(dirname "$0")/lib.sh"

before=$(sudo ls /home/oaw/releases)
if ansible-playbook site.yml > refused.log \
  -e '{"api_worker": {"account_id": "0123456789abcdef0123456789abcdef", "name": "missing", "index_password": "ci-worker-password"}}'; then
  echo "A Worker was deployed that nobody had created"; exit 1
fi
grep -q 'Cloudflare answered 404 when asked for the Worker missing' refused.log || { cat refused.log; exit 1; }
test "$(sudo ls /home/oaw/releases)" = "$before"
if grep '"method": "PUT".*/scripts/missing' "$STAND_INS/cloudflare.log"; then
  exit 1
fi
