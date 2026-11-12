#!/usr/bin/env bash
# HTTPS servers with their own CA stand in for the managed OpenSearch cluster and for Cloudflare's API.
set -euo pipefail

d="$RUNNER_TEMP/stand-ins"
mkdir "$d"

openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Test CA" -keyout "$d/ca.key" -out "$d/ca.pem" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign"
for host in opensearch.localhost api.cloudflare.com; do
  openssl req -newkey rsa:2048 -nodes -subj "/CN=$host" -keyout "$d/$host.key" -out "$d/$host.csr"
  openssl x509 -req -in "$d/$host.csr" -CA "$d/ca.pem" -CAkey "$d/ca.key" -days 2 -out "$d/$host.pem" -extfile /dev/stdin <<EOF
subjectAltName=DNS:$host
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
authorityKeyIdentifier=keyid,issuer
subjectKeyIdentifier=hash
EOF
done
sudo cp "$d/ca.pem" /usr/local/share/ca-certificates/test-ca.crt
sudo update-ca-certificates

# nginx looks the cluster up with systemd-resolved, which answers names under .localhost itself,
# and the runner's doesn't answer from /etc/hosts.
resolvectl query opensearch.localhost
setsid nohup python3 tests/fake_opensearch.py 25060 "$d/opensearch.localhost.pem" "$d/opensearch.localhost.key" > "$d/opensearch.out" 2>&1 &

# construct.coffee and Ansible read /etc/hosts, and only call Cloudflare on port 443,
# so nginx serves this stand-in, once installed.
echo "127.0.0.1 api.cloudflare.com" | sudo tee -a /etc/hosts
setsid nohup python3 tests/fake_cloudflare.py 8787 test-cloudflare-token "$d/cloudflare.log" > "$d/cloudflare.out" 2>&1 &
sudo mkdir -p /etc/nginx/conf.d
sudo tee /etc/nginx/conf.d/fake-cloudflare.conf <<EOF
server {
    listen 443 ssl;
    server_name api.cloudflare.com;
    ssl_certificate $d/api.cloudflare.com.pem;
    ssl_certificate_key $d/api.cloudflare.com.key;
    location / {
        proxy_pass http://127.0.0.1:8787;
    }
}
EOF

echo "STAND_INS=$d" >> "$GITHUB_ENV"
