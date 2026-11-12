#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"

state() {
  running_release
  sudo ls /home/oaw/releases
  sudo -u oaw git --git-dir /home/oaw/repo.git rev-parse under-test
  sudo -u oaw -H pm2 jlist | jq -c 'map(.pid)'
  worker_uploads
}
before=$(state)

git clone -q --branch under-test "$RUNNER_TEMP/repos/api.git" "$src"
sed -i "s/^S.version ?= '\(.*\)'/S.version ?= '\1-upgraded'/" "$src/worker/src/api.coffee"
git -C "$src" commit -qam "Upgrade"
serve_src

ansible-playbook site.yml --check --diff
test "$(state)" = "$before"
