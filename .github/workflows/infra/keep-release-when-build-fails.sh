#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"

failed_at_build() {
  awk '/^TASK \[/ { build = /^TASK \[api : Run npm run build\]/ } build && /^fatal: \[runner\]/ { found = 1 } END { exit !found }' "$1"
}

running=$(running_release)
echo "broken = (" >> "$src/worker/src/api.coffee"
git -C "$src" commit -qam "Break the build"
serve_src

if ansible-playbook site.yml > failed-build.log; then
  echo "A broken build was deployed"; exit 1
fi
if ! failed_at_build failed-build.log; then
  echo "The run failed, but not at the build:"; tail -n 40 failed-build.log; exit 1
fi

test "$(running_release)" = "$running"
curl -fsS http://localhost:4000/status > /dev/null
test "$(worker_uploads)" = 2
