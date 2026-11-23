#!/usr/bin/env bash
# The inventory makes 127.0.0.1 stand in for Cloudflare, so the visitor here is 127.0.0.2.
set -euo pipefail

root="$STAND_INS/pebble/root.pem"
curl -fsS -o "$root" https://localhost:15000/roots/0

request() {
  curl -s --cacert "$root" --resolve test.api.example.org:443:127.0.0.1 --interface 127.0.0.2 "$@" \
    https://test.api.example.org/status
}

# The API may still be starting. The limit allows 2 requests a second, so waiting uses none of the burst.
for _ in {1..60}; do
  request -f -o /dev/null 2> /dev/null && break
  sleep 0.5
done
request -f | jq -e .version

# A visitor who changes CF-Connecting-IP each time is still one visitor. The burst allows 100 requests at once.
codes=$(for i in {1..150}; do request -o /dev/null -w '%{http_code}\n' -H "CF-Connecting-IP: 192.0.2.$i"; done)
if ! grep -q '^429$' <<< "$codes"; then
  echo "nginx didn't limit 150 requests from one address:" >&2
  sort <<< "$codes" | uniq -c >&2
  exit 1
fi

serial() {
  openssl s_client -connect 127.0.0.1:443 -servername test.api.example.org < /dev/null 2> /dev/null \
    | openssl x509 -noout -serial
}

# Renews as certbot's timer does, though the certificate isn't near expiry. nginx only serves the new certificate
# if the deploy hook reloaded it. --dry-run would ask Let's Encrypt's staging server instead.
before=$(serial)
sudo certbot renew --force-renewal --no-random-sleep-on-renew
for _ in {1..50}; do
  [ "$(serial)" != "$before" ] && exit 0
  sleep 0.1
done
echo "nginx still serves the certificate from before the renewal." >&2
exit 1
