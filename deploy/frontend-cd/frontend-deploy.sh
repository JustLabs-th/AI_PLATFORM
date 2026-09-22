#!/usr/bin/env bash
set -euo pipefail

deploy_dir="/home/jmadmin/ai-frontend-cd"
compose_file="${deploy_dir}/docker-compose.yml"
registry_prefix="registry.dxfa.srt/sumitomorubber_thailand/ai-frontend:"
lock_file="${deploy_dir}/deploy.lock"

read -r image
case "${image}" in
  "${registry_prefix}"[0-9a-f][0-9a-f]*) ;;
  *) echo "Rejected image reference" >&2; exit 2 ;;
esac

exec 9>"${lock_file}"
flock -n 9 || { echo "Another frontend deployment is active" >&2; exit 3; }

previous="$(docker inspect ai-frontend --format '{{.Config.Image}}' 2>/dev/null || true)"
printf '%s\n' "${previous}" >"${deploy_dir}/previous-image"
docker pull "${image}"

if docker ps -a --format '{{.Names}}' | grep -qx ai-frontend && \
   [[ "$(docker inspect ai-frontend --format '{{index .Config.Labels "com.docker.compose.project"}}' 2>/dev/null || true)" != "ai-frontend-cd" ]]; then
  docker rm -f ai-frontend >/dev/null
fi

printf 'FRONTEND_IMAGE=%s\n' "${image}" >"${deploy_dir}/.env"
docker compose --project-name ai-frontend-cd --file "${compose_file}" up -d --no-deps frontend

healthy=false
for _ in $(seq 1 45); do
  status="$(docker inspect ai-frontend --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' 2>/dev/null || true)"
  if [[ "${status}" == "healthy" ]]; then healthy=true; break; fi
  if [[ "${status}" == "exited" || "${status}" == "dead" ]]; then break; fi
  sleep 2
done

if [[ "${healthy}" == "true" ]] && curl --fail --silent --show-error --output /dev/null \
  http://127.0.0.1:3001/index/ai-initiative; then
  echo "Frontend deployed: ${image}"
  exit 0
fi

echo "Frontend health check failed; rolling back" >&2
if [[ -n "${previous}" ]]; then
  printf 'FRONTEND_IMAGE=%s\n' "${previous}" >"${deploy_dir}/.env"
  docker compose --project-name ai-frontend-cd --file "${compose_file}" up -d --no-deps frontend
fi
exit 1
