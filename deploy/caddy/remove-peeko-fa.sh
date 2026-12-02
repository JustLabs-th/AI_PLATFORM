#!/usr/bin/env bash
# One-time operator-requested cleanup after the 2026-11-30 migration.
set -euo pipefail
cd "$(dirname "$0")"
[[ "${1:-}" == --execute ]] || { echo 'Prepared only; pass --execute to apply the reviewed retirement.'; exit 0; }
expected=e24475059e6f5b514f82ab457aeb9be3241d53980992d7024de1fe6460609566
backup=../backups/caddy-pre-peeko-fa-removal-20261130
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
docker exec gateway-caddy-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile > validate-peeko-fa-production.log 2>&1
docker exec gateway-caddy-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile > reload-retirement.log 2>&1
python3 smoke.py --ca srt-platform-root-ca.crt --output peeko-fa-smoke-after.json > peeko-fa-smoke-after.log
python3 verify_retirement.py --ca srt-platform-root-ca.crt --container gateway-caddy-caddy-1 --port 443 --http-port 80 --output peeko-fa-production-results.json > peeko-fa-production.log
python3 verify_production.py --ca srt-platform-root-ca.crt > production-summary.log
trap - ERR
docker compose -p gateway-caddy-canary -f compose.yml -f compose.canary.yml stop caddy
echo 'Retirement applied; previous Caddy configuration retained for rollback.'
head -4 peeko-fa-smoke-after.log
head -4 peeko-fa-production.log
head -4 production-summary.log
