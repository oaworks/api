# shellcheck shell=bash
# Sourced by the scripts that change the API's code and deploy it.

export GIT_AUTHOR_NAME=CI GIT_AUTHOR_EMAIL=ci@example.org GIT_COMMITTER_NAME=CI GIT_COMMITTER_EMAIL=ci@example.org

# A checkout of the code that the api role deploys.
src="$RUNNER_TEMP/src"

serve_src() {
  git -C "$src" push -q origin HEAD:under-test
}

running_release() {
  sudo readlink /home/oaw/api
}

worker_uploads() {
  jq -s 'map(select(.method == "PUT" and (.path | endswith("/scripts/ci-api")))) | length' "$STAND_INS/cloudflare.log"
}
