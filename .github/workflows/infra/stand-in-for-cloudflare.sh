#!/usr/bin/env bash
# Stands in for the Origin certificate that OpenTofu gets from Cloudflare, and for Cloudflare's API, which
# deploying the Worker calls.
set -euo pipefail

d="$RUNNER_TEMP/stand-ins"
mkdir "$d"

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=bg.api.example.org" \
  -addext "subjectAltName=DNS:api.example.org,DNS:bg.api.example.org,DNS:static.example.org,DNS:idx.example.org" \
  -keyout "$d/origin.key" -out "$d/origin.pem"

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Test CA" -keyout "$d/ca.key" -out "$d/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
openssl req -newkey rsa:2048 -nodes -subj "/CN=api.cloudflare.com" -keyout "$d/api.key" -out "$d/api.csr"
openssl x509 -req -in "$d/api.csr" -CA "$d/ca.pem" -CAkey "$d/ca.key" -days 2 -out "$d/api.pem" -extfile /dev/stdin <<EOF
subjectAltName=DNS:api.cloudflare.com
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
authorityKeyIdentifier=keyid,issuer
subjectKeyIdentifier=hash
EOF
sudo cp "$d/ca.pem" /usr/local/share/ca-certificates/test-ca.crt
sudo update-ca-certificates

# construct.coffee and Ansible read /etc/hosts, and only call Cloudflare on port 443,
# so nginx serves the stand-in, once installed.
echo "127.0.0.1 api.cloudflare.com" | sudo tee -a /etc/hosts
setsid nohup python3 tests/fake_cloudflare.py 8787 test-cloudflare-token "$d/cloudflare.log" ci-api > "$d/cloudflare.out" 2>&1 &
sudo mkdir -p /etc/nginx/conf.d
sudo tee /etc/nginx/conf.d/fake-cloudflare.conf <<EOF
server {
    listen 443 ssl;
    server_name api.cloudflare.com;
    ssl_certificate $d/api.pem;
    ssl_certificate_key $d/api.key;
    location / {
        proxy_pass http://127.0.0.1:8787;
    }
}
EOF

{
  echo "ORIGIN_CERTIFICATE_DIR=$d"
  echo "STAND_INS=$d"
} >> "$GITHUB_ENV"
