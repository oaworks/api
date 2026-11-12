#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/lib.sh"

previous=$(running_release)
ansible-playbook site.yml
running=$(running_release)
test "$running" != "$previous"
test "$(sudo cat /home/oaw/.worker-release)" = "$running"
test "$(worker_uploads)" = 2

# Pruning once kept the previous release only on the run that switched away from it.
ansible-playbook site.yml
test "$(running_release)" = "$running"
sudo test -d "$previous"
