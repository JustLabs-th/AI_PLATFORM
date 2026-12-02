#!/usr/bin/env bash
# One-time operator-requested cleanup after the 2026-11-30 migration.
set -euo pipefail
cd "$(dirname "$0")"
[[ "${1:-}" == --execute ]] || { echo 'Prepared only; pass --execute to apply the reviewed retirement.'; exit 0; }
expected=eced50140adb2066bf738e581b2f00d97b0e2d58bfed59494c4c105c7e5c1e72
backup=../backups/caddy-pre-retirement-20261130
[[ "$(sha256sum Caddyfile | cut -d' ' -f1)" == "$expected" ]]
[[ "$(docker exec gateway-caddy-caddy-1 sha256sum /etc/caddy/Caddyfile | cut -d' ' -f1)" == "$expected" ]]
[[ "$(sha256sum "$backup/Caddyfile" | cut -d' ' -f1)" == "$expected" ]]
chmod 700 "$backup"
restore_on_error() {
    echo 'Cleanup verification failed; restoring previous Caddy configuration.' >&2
    cat "$backup/Caddyfile" > Caddyfile
    cp "$backup/routes.json" routes.json
    docker exec gateway-caddy-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
}
trap restore_on_error ERR
# Preserve the inode mounted by the running container.
cat Caddyfile.candidate > Caddyfile
docker exec gateway-caddy-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile > validate-retirement-production.log 2>&1
docker exec gateway-caddy-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile > reload-retirement.log 2>&1
python3 smoke.py --ca srt-platform-root-ca.crt --output retirement-smoke-after.json > retirement-smoke-after.log
python3 verify_retirement.py --ca srt-platform-root-ca.crt --container gateway-caddy-caddy-1 --port 443 --http-port 80 --output retirement-production-results.json > retirement-production.log
python3 verify_production.py --ca srt-platform-root-ca.crt > production-summary.log
trap - ERR
docker compose -p gateway-caddy-canary -f compose.yml -f compose.canary.yml stop caddy
echo 'Retirement applied; previous Caddy configuration retained for rollback.'
head -4 retirement-smoke-after.log
head -4 retirement-production.log
head -4 production-summary.log
