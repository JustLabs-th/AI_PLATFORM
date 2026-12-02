#!/usr/bin/env bash
# Run from ~/gateway/caddy only after the operator approves the production cutover.
set -euo pipefail
cd "$(dirname "$0")"
if [[ "${1:-}" != "--execute" ]]; then
    echo 'Prepared only. Run bash switch.sh --execute after production cutover approval.'
    exit 0
fi
expected=248c00bab98db12145e023c91ccd16dacf401944744f1d65f538e237ff7292e8
actual=$(sha256sum ../nginx/nginx.conf | cut -d' ' -f1)
[[ "$actual" == "$expected" ]] || { echo 'STOP: nginx config changed since the reviewed snapshot'; exit 1; }
effective=$(docker exec gateway-nginx-1 sha256sum /etc/nginx/conf.d/default.conf | cut -d' ' -f1)
[[ "$effective" == "$expected" ]] || { echo 'STOP: running nginx has a different mounted config'; exit 1; }
docker exec gateway-nginx-1 nginx -t
docker compose -p gateway-caddy -f compose.yml config --quiet
docker compose -p gateway-caddy -f compose.yml run --rm --no-deps --pull never caddy \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile > validate-production.log 2>&1
python3 smoke.py --ca srt-platform-root-ca.crt --port 8443 --output smoke-before.json > smoke-before.log
backup="../backups/caddy-cutover-$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$backup"
chmod 700 "$backup"
cp ../nginx/nginx.conf ../docker-compose.yml "$backup/"
docker inspect gateway-nginx-1 --format '{{.Image}}' > "$backup/nginx-image-id.txt"
sha256sum Caddyfile compose.yml > "$backup/caddy-checksums.txt"
echo "$backup" > last-backup.txt

rollback_on_error() {
    echo 'Cutover failed; restoring nginx automatically.' >&2
    docker compose -p gateway-caddy -f compose.yml stop caddy || true
    docker compose -f ../docker-compose.yml start nginx
}
trap rollback_on_error ERR
docker compose -f ../docker-compose.yml stop -t 30 nginx
docker compose -p gateway-caddy -f compose.yml up -d --pull never caddy
ready=0
for attempt in $(seq 1 30); do
    if python3 smoke.py --ca srt-platform-root-ca.crt --output smoke-after.json > smoke-after.log 2>&1; then
        ready=1
        break
    fi
    sleep 1
done
[[ "$ready" == 1 ]]
trap - ERR
docker compose -p gateway-caddy-canary -f compose.yml -f compose.canary.yml stop caddy
echo 'Caddy now serves 80/443. nginx is retained, stopped, for rollback.'
echo "Backup: $backup"
