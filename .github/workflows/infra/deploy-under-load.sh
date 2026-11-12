#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"

git clone -q --branch under-test "$RUNNER_TEMP/repos/api.git" "$src"
sed -i "s/^S.version ?= '\(.*\)'/S.version ?= '\1-upgraded'/" "$src/worker/src/api.coffee"
git -C "$src" commit -qam "Upgrade"
serve_src

(while true; do curl -s -o /dev/null --max-time 5 -w '%{http_code}\n' http://localhost:4000/status; sleep 0.05; done) > responses.txt &
requests=$!
ansible-playbook site.yml
kill "$requests"

sort responses.txt | uniq -c
if grep -qv '^200$' responses.txt; then echo "Some requests failed during the deploy"; exit 1; fi
curl -fsS http://localhost:4000/status | jq -e '.version | endswith("-upgraded")'
test "$(sudo cat /home/oaw/.worker-release)" = "$(sudo readlink /home/oaw/api)"
test "$(worker_uploads)" = 2
