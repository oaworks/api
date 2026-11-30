#!/usr/bin/env bash
# Writes each user's API key from the API's users index into its Worker's key-value store, as
# auth/apikey/<key> → user ID. The Worker finds a user by API key only there, so on an instance whose
# users were copied into the index, it refuses every API key until this has run. See "Users' API keys"
# in deploy/README.md.
#
# Run it on the host, as oaw:
#   ssh oaw@<host> bash -s < deploy/scripts/seed-kv-apikeys.sh
#   ssh oaw@<host> bash -s -- --max-writes 800 < deploy/scripts/seed-kv-apikeys.sh
set -euo pipefail

usage() {
  echo "Usage: seed-kv-apikeys.sh [--max-writes N]" >&2
  exit 2
}

max_writes=
while (( $# )); do
  case $1 in
    --max-writes) [[ ${2:-} =~ ^[0-9]+$ ]] || usage; max_writes=$2; shift 2 ;;
    *) usage ;;
  esac
done

api_dir=${API_DIR:-$HOME/api}
settings=$api_dir/worker/secrets/settings.json
server=$api_dir/server/secrets/server.json
bundle=$api_dir/server/dist/server.js
for file in "$settings" "$server" "$bundle"; do
  [[ -r $file ]] || { echo "Can't read $file: run this as oaw on a host that site.yml has set up." >&2; exit 1; }
done

# The server overrides settings.json's top-level keys with server.json's, as worker/src/api.coffee does.
merged=$(jq -s '.[0] + .[1]' "$settings" "$server")
name=$(jq -r '.name // "OA.Works"' <<< "$merged")
users_index=$(jq -r --arg name "$name" '(.index.name // $name) | ascii_downcase | gsub("\\s"; "")' <<< "$merged")_users
index_url=$(jq -r '.index.url // "http://127.0.0.1:9200"' <<< "$merged")
index_url=${index_url%/}
kv_url=$(jq -r '.kv | strings' <<< "$merged")
kv_url=${kv_url%/}

if [[ ! $kv_url =~ ^https?:// ]]; then
  echo "server.json's kv isn't a URL, so the server has no Worker key-value store to write to." >&2
  exit 1
fi
if [[ $kv_url =~ ^https?://([^/:]+\.)?oa\.works([/:]|$) ]]; then
  echo "server.json's kv is $kv_url, which is production's key-value store. Refusing to write to it." >&2
  exit 1
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"

# The system token is built into the server's bundle; this reads it as construct.coffee does.
token=$(node -e '
  const bundle = require("fs").readFileSync(process.argv[1], "utf8")
  process.stdout.write(bundle.split("SECRETS_SETTINGS")[1].split("\"system\":\"")[1].split("\"")[0])
' "$bundle")
(umask 077; printf 'x-%s-system: %s\n' "${name,,}" "$token" > "$work/header")

status=$(curl -sS -o /dev/null -w '%{http_code}' -H @"$work/header" "$kv_url/list/auth/apikey/")
if [[ $status != 200 ]]; then
  echo "$kv_url/list answered $status with this release's system token. Has site.yml deployed this release's Worker?" >&2
  exit 1
fi

count=$(curl -fsS "$index_url/$users_index/_count" | jq .count)
if (( count > 10000 )); then
  echo "$users_index has $count users, more than one search returns. This script doesn't page through them." >&2
  exit 1
fi
curl -fsS "$index_url/$users_index/_search?size=10000&_source=apikey" \
  | jq '[.hits.hits[] | {id: ._id, apikey: ._source.apikey}]' > "$work/users.json"

found=$(jq length "$work/users.json")
if (( found != count )); then
  echo "$users_index counted $count users, but the search returned $found." >&2
  exit 1
fi

# The Worker reads an API key from the URL's path, so keys that a path would change can't go through it.
# Production's backend refuses a key that two users share, so the Worker should too.
jq '
  map(select(.apikey | type == "string" and . != ""))
  | group_by(.apikey)
  | { shared: (map(select(length > 1)) | add // []),
      usable: map(select(length == 1) | .[0]) }
  | .unsafe = (.usable | map(select(.apikey | test("^[A-Za-z0-9_-]+$") | not)))
  | .usable = (.usable | map(select(.apikey | test("^[A-Za-z0-9_-]+$"))))
' "$work/users.json" > "$work/sorted.json"

already=0 written=0 deferred=0 failed=0
while IFS=$'\t' read -r apikey id; do
  url="$kv_url/auth/apikey/$apikey"
  current=$(curl -sS -H @"$work/header" "$url" || true)
  current=${current#\"}
  current=${current%\"}
  if [[ $current == "$id" ]]; then
    already=$((already + 1))
    continue
  fi
  if [[ -n $max_writes ]] && (( written >= max_writes )); then
    deferred=$((deferred + 1))
    continue
  fi
  status=$(curl -sS -o /dev/null -w '%{http_code}' -X POST -H @"$work/header" \
    -H 'content-type: text/plain' --data-binary "$id" "$url" || true)
  if [[ $status == 200 ]]; then
    written=$((written + 1))
  else
    failed=$((failed + 1))
  fi
done < <(jq -r '.usable[] | [.apikey, .id] | @tsv' "$work/sorted.json")

cat <<EOF
Users in $users_index: $count
  Without an API key: $(jq '[.[] | select(.apikey | type != "string" or . == "")] | length' "$work/users.json")
  Skipped, sharing an API key with another user: $(jq '.shared | length' "$work/sorted.json")
  Skipped, with an API key that can't go in a URL path: $(jq '.unsafe | length' "$work/sorted.json")
Already in $kv_url: $already
Written: $written
Left for another run (--max-writes): $deferred
Failed: $failed
EOF

if (( written > 0 )); then
  echo "The Worker answers before it has stored a key, so run this again in a few minutes: it should write nothing."
fi
(( failed == 0 ))
