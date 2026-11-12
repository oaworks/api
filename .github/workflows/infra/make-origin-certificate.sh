#!/usr/bin/env bash
# A self-signed certificate stands in for the Cloudflare Origin one that OpenTofu creates.
set -euo pipefail

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=bg.api.example.org" \
  -addext "subjectAltName=DNS:api.example.org,DNS:bg.api.example.org,DNS:static.example.org,DNS:idx.example.org" \
  -keyout "$RUNNER_TEMP/origin.key" -out "$RUNNER_TEMP/origin.pem"

echo "ORIGIN_CERTIFICATE_DIR=$RUNNER_TEMP" >> "$GITHUB_ENV"
