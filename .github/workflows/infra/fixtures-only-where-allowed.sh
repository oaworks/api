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
refused --check
grep -q 'sudo install -D -m 0644 /dev/null /etc/oaworks/allow-destructive-playbooks' refused.log

# Allowed, it goes on to download fixtures, and finds none at an address nothing listens on.
sudo install -D -m 0644 /dev/null /etc/oaworks/allow-destructive-playbooks
if ansible-playbook fixtures.yml --tags get -e fixtures_url=http://127.0.0.1:9 > allowed.log; then
  echo "fixtures.yml found fixtures where there are none"; exit 1
fi
grep -q 'There are no fixtures at http://127.0.0.1:9/fixtures' allowed.log || { cat allowed.log; exit 1; }
sudo rm /etc/oaworks/allow-destructive-playbooks
