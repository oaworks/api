#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"

state() {
  sudo readlink /home/oaw/api
  sudo ls /home/oaw/releases
  sudo -u oaw git --git-dir /home/oaw/repo.git rev-parse under-test
  sudo -u oaw -H pm2 jlist | jq -c 'map(.pid)'
}
before=$(state)

"$(dirname "$0")/site-changes-nothing.sh" --check --diff

sudo sed -i 's/test-mail-key/set-by-hand/' /home/oaw/api/worker/secrets/mail.json
sed -i "s/-upgraded'/-planned'/" "$src/worker/src/api.coffee"
git -C "$src" commit -qam "Plan a new version"
serve_src

ansible-playbook site.yml --check --diff | tee planned.log
grep -q "Would build $(git -C "$src" rev-parse --short=12 HEAD)-" planned.log
grep -q 'worker/secrets/mail.json: apikey differs on the host' planned.log
if grep -q 'set-by-hand' planned.log; then echo "The plan printed a setting's value"; exit 1; fi

test "$(state)" = "$before"
