#!/usr/bin/env bash
# Runs only site.yml's checks, against the runner in the place of each environment's host.
set -euo pipefail

d=$(mktemp -d)
overrides=group_vars/all/overrides.yml
trap 'rm -rf "$d" "$overrides"; sudo rm -f /etc/oaworks/environment' EXIT

host() {
  echo "{hosts: {$1: {ansible_connection: local, ansible_python_interpreter: /usr/bin/python3, $2}}}"
}
live=$(host live-host "api_env: live, api_domain: example.org, api_onepassword_vault: Backend Secrets, api_onepassword_item: Live")
staging=$(host staging-host "api_env: staging, api_domain: staging.example.org, api_onepassword_vault: Backend Secrets, api_onepassword_item: Staging")

cat > "$d/live.yml" <<< "{droplet: {children: {live: {}}}, live: $live}"
cat > "$d/staging.yml" <<< "{droplet: {children: {staging: {}}}, staging: $staging}"
cat > "$d/both.yml" <<< "{droplet: {children: {live: {}, staging: {}}}, live: $live, staging: $staging}"
cat > "$d/old.yml" <<< "{droplet: $live}"
cat > "$d/local.yml" <<< "{local: $(host local-host "api_env: local")}"
cat > "$d/bare.yml" <<< "{live: {hosts: {live-host: {}}}, staging: {hosts: {staging-host: {}}}}"

mark() { echo "$1" | sudo install -D -m 0644 /dev/stdin /etc/oaworks/environment; }
unmark() { sudo rm -f /etc/oaworks/environment; }

checks() {
  ansible-playbook -i "$d/$1.yml" site.yml --tags always "${@:2}" < /dev/null > "$d/log" 2>&1
}

passes() {
  echo "passes: $*"
  checks "$@" || { cat "$d/log"; exit 1; }
}

# Takes part of the message, then what to run.
refused() {
  echo "refused: ${*:2}"
  if checks "${@:2}"; then
    cat "$d/log"; echo "That run wasn't refused."; exit 1
  fi
  # Ansible wraps long messages.
  tr -s ' \n' ' ' < "$d/log" | grep -qF -- "$1" || { cat "$d/log"; echo "It wasn't refused with: $1"; exit 1; }
}

# Types an answer in a terminal, once Ansible asks for it.
answers() {
  echo "answers: $1"
  : > "$d/terminal"
  {
    for _ in {1..300}; do
      grep -q 'to continue' "$d/terminal" && break
      sleep 0.2
    done
    # Ansible throws away what was typed before it's ready to read.
    sleep 1
    printf '%s\r' "$1"
    sleep 5
  } | script -qefc "ansible-playbook -i '$d/live.yml' site.yml --tags always" "$d/terminal" > /dev/null
}

# Takes a host, then the account, vault and item that its group's variables give it.
reads() {
  echo "reads: $1 reads $4"
  ansible-inventory -i "$d/bare.yml" --host "$1" > "$d/host"
  for value in "${@:2}"; do
    grep -qF "\"$value\"" "$d/host" || { cat "$d/host"; echo "$1 doesn't read $value"; exit 1; }
  done
}

reads live-host PX7BWDGSQBDBLLPQMT7HQTA2ZM bsab4daikszjdbv6b6fs5aqdse zsabsm5e6u2czjkuynqgtxglpm
reads staging-host PX7BWDGSQBDBLLPQMT7HQTA2ZM dg2otfrdtgzk2pzsvciych3pm4 rffvcvnquwrrpanoxfwcvuphiu

mark staging
passes staging
passes staging --check
passes both --limit staging
refused 'deploy to live and staging together' both
refused 'Use -i inventory.live.yml' old
refused 'is a staging host, but api_env is live' staging -e api_env=live
refused 'is marked staging in its /etc/oaworks/environment' live -e confirm_domain=example.org
refused 'is marked staging in its /etc/oaworks/environment' live --check
refused 'is marked staging in its /etc/oaworks/environment' local
refused '1Password has live for op://Backend Secrets/Live/environment, which must be staging' staging -e api_onepassword_item=Live
refused '1Password has no value for op://Backend Secrets/CI/environment' staging -e api_onepassword_item=CI

touch "$overrides"
refused 'Move it to group_vars/staging/overrides.yml' staging
unmark
passes local
rm "$overrides"

refused 'run this once: ssh' staging
mark live
passes live -e confirm_domain=example.org
passes live --check
refused "its domain wasn't confirmed" live
refused "its domain wasn't confirmed" live -e confirm_domain=staging.example.org
refused 'is marked live in its /etc/oaworks/environment' staging
answers example.org || { cat "$d/terminal"; exit 1; }
if answers staging.example.org; then
  cat "$d/terminal"; echo "A wrong answer deployed to live."; exit 1
fi

# --tags can't skip the checks.
unmark
if ansible-playbook -i "$d/staging.yml" site.yml --tags nginx > "$d/log" 2>&1; then
  cat "$d/log"; exit 1
fi
grep -q 'has no /etc/oaworks/environment' "$d/log"
