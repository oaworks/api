#!/usr/bin/env bash
# Runs site.yml, with any arguments given, and fails if it changes anything.
set -euo pipefail

log=$(mktemp)
ansible-playbook site.yml "$@" | tee "$log"
grep -Eq 'runner +: ok=[0-9]+ +changed=0 +unreachable=0 +failed=0' "$log"
