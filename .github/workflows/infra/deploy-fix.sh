#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"

git -C "$src" revert --no-edit HEAD > /dev/null
serve_src

ansible-playbook site.yml
ansible-playbook verify.yml
"$(dirname "$0")/site-changes-nothing.sh"
