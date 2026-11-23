#!/usr/bin/env bash
# Stands in for Let's Encrypt with Pebble, its test server, which checks the test hostname over HTTP as Let's
# Encrypt does. Run after stand-in-for-cloudflare.sh, whose test CA Pebble's own certificate comes from.
set -euo pipefail

version=v2.10.1
sha256=4f2fcb5bca8c85c9cf73ad140fccfc0d2be40bd81ab99879c79b7b8a0b4f70ed
d="$STAND_INS/pebble"
mkdir "$d"

curl -fsSL -o "$d/pebble.tar.gz" "https://github.com/letsencrypt/pebble/releases/download/$version/pebble-linux-amd64.tar.gz"
echo "$sha256  $d/pebble.tar.gz" | sha256sum -c --quiet
tar -xzf "$d/pebble.tar.gz" -C "$d" --strip-components=3 pebble-linux-amd64/linux/amd64/pebble
# The release's archive doesn't mark it executable.
chmod +x "$d/pebble"

# Pebble publishes a CA for this, but also its key, so it isn't trusted here.
openssl req -newkey rsa:2048 -nodes -subj "/CN=localhost" -keyout "$d/localhost.key" -out "$d/localhost.csr"
openssl x509 -req -in "$d/localhost.csr" -CA "$STAND_INS/ca.pem" -CAkey "$STAND_INS/ca.key" -days 2 \
  -out "$d/localhost.pem" -extfile <(echo "subjectAltName=DNS:localhost")

cat > "$d/config.json" <<EOF
{
  "pebble": {
    "listenAddress": "127.0.0.1:14000",
    "managementListenAddress": "127.0.0.1:15000",
    "certificate": "$d/localhost.pem",
    "privateKey": "$d/localhost.key",
    "httpPort": 80,
    "tlsPort": 5001
  }
}
EOF

# Pebble looks the name up in /etc/hosts. By default it waits before each check, and rejects some requests at
# random to test clients' retries.
echo "127.0.0.1 test.api.example.org" | sudo tee -a /etc/hosts
PEBBLE_VA_NOSLEEP=1 PEBBLE_WFE_NONCEREJECT=0 setsid nohup "$d/pebble" -config "$d/config.json" > "$d/pebble.out" 2>&1 &

for _ in {1..50}; do
  curl -fsS -o /dev/null https://localhost:14000/dir 2>/dev/null && break
  sleep 0.1
done
curl -fsS -o /dev/null https://localhost:14000/dir
