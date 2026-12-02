#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [[ "${1:-}" != "--execute" ]]; then
    echo 'Run bash rollback.sh --execute to restore the untouched nginx gateway.'
    exit 0
fi
docker compose -p gateway-caddy -f compose.yml stop -t 30 caddy
docker compose -f ../docker-compose.yml start nginx
python3 smoke.py --ca srt-platform-root-ca.crt --output smoke-rollback.json
