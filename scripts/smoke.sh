#!/bin/sh
# Smoke test of a deployed YaJai (BRD 12.2). Run from anywhere on the server, with the stack up:
#   scripts/smoke.sh
# 1) through Caddy from outside: HTTPS, health, security headers, the web app
# 2) inside the api container (scripts/smoke.ts): register, patient, simulated device pairing, one round
set -eu

cd "$(dirname "$0")/../deploy"
DOMAIN="$(sed -n 's/^DOMAIN=//p' .env | tr -d '\r')"
[ -n "$DOMAIN" ] || { echo "smoke: DOMAIN is not set in deploy/.env" >&2; exit 1; }
# a localhost test uses Caddy's own local certificate, which curl does not know
insecure=""
[ "$DOMAIN" = "localhost" ] && insecure="--insecure"
base="https://$DOMAIN"

curl -fsS $insecure "$base/healthz" | grep -q '"ok":true' || { echo "smoke: $base/healthz is not ok" >&2; exit 1; }
echo "✓ $base/healthz"
headers="$(curl -fsSI $insecure "$base/")"
for h in strict-transport-security content-security-policy x-content-type-options; do
  echo "$headers" | grep -qi "^$h:" || { echo "smoke: header $h missing on $base/" >&2; exit 1; }
done
echo "✓ HSTS, CSP and nosniff headers"
curl -fsS $insecure "$base/" | grep -q '<div id="root">' || { echo "smoke: $base/ is not the web app" >&2; exit 1; }
echo "✓ web app served"

docker compose exec -T api node --import tsx scripts/smoke.ts
