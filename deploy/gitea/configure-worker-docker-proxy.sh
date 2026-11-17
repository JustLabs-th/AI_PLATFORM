#!/usr/bin/env bash
set -euo pipefail

if [[ "$(id -u)" -ne 0 ]]; then
  echo "Run with: sudo -E bash $0" >&2
  exit 1
fi

if [[ -z "${HTTP_PROXY:-}" ]]; then
  read -r -s -p "HTTP proxy URL (including username/password): " HTTP_PROXY
  printf '\n'
fi
: "${HTTP_PROXY:?HTTP proxy URL is required}"
HTTPS_PROXY="${HTTPS_PROXY:-${HTTP_PROXY}}"
base_no_proxy="${NO_PROXY:-localhost,127.0.0.1}"
for entry in .dxfa.srt .digitaltransformation-fa.srt tianyan.ai .tianyan.ai 192.168.100.0/24 192.168.89.0/24; do
  case ",${base_no_proxy}," in
    *",${entry},"*) ;;
    *) base_no_proxy="${base_no_proxy},${entry}" ;;
  esac
done

install -d -m 0755 /etc/systemd/system/docker.service.d
if [[ -f /etc/systemd/system/docker.service.d/http-proxy.conf ]]; then
  cp -a /etc/systemd/system/docker.service.d/http-proxy.conf \
    "/etc/systemd/system/docker.service.d/http-proxy.conf.previous"
fi

umask 077
proxy_file="$(mktemp)"
trap 'rm -f -- "${proxy_file}"' EXIT
printf '%s\n' \
  '[Service]' \
  "Environment=\"HTTP_PROXY=${HTTP_PROXY}\"" \
  "Environment=\"HTTPS_PROXY=${HTTPS_PROXY}\"" \
  "Environment=\"NO_PROXY=${base_no_proxy}\"" >"${proxy_file}"
install -m 0600 "${proxy_file}" /etc/systemd/system/docker.service.d/http-proxy.conf

systemctl daemon-reload
systemctl restart docker

for _ in $(seq 1 30); do
  docker info >/dev/null 2>&1 && break
  sleep 1
done
docker info >/dev/null
docker pull docker.io/gitea/act_runner:latest

echo "Docker proxy updated and the stable Gitea runner image is ready."
