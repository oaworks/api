#!/usr/bin/env bash
set -euo pipefail

refused() {
  if ansible-playbook fixtures.yml "$@" > refused.log; then
    echo "fixtures.yml ran on a host that doesn't allow destructive playbooks"; exit 1
  fi
  grep -q 'only runs on hosts that have the file /etc/oaworks/allow-destructive-playbooks' refused.log || { cat refused.log; exit 1; }
}

refused
refused --tags load
