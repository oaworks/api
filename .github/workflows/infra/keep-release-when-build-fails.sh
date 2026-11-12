#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"

failed_at_build() {
  awk '/^TASK \[/ { build = /^TASK \[api : Run npm run build\]/ } build && /^fatal: \[runner\]/ { found = 1 } END { exit !found }' "$1"
}

echo "broken = (" >> "$src/worker/src/api.coffee"
git -C "$src" commit -qam "Break the build"
serve_src

for attempt in 1 2; do
  if ansible-playbook site.yml > failed-build.log; then
    echo "Run $attempt deployed a broken build"; exit 1
  fi
  if ! failed_at_build failed-build.log; then
    echo "Run $attempt failed, but not at the build:"; tail -n 40 failed-build.log; exit 1
  fi
done

curl -fsS http://localhost:4000/status | jq -e '.version | endswith("-upgraded")'
test "$(worker_uploads)" = 2
