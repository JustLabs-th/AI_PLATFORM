#!/usr/bin/env bash
set -euo pipefail

profile="${1:-}"
ca_source="${2:-/tmp/srt-platform-root-ca.crt}"

case "${profile}" in
  edge|worker) ;;
  *) echo "Usage: sudo bash install-cert-linux.sh <edge|worker> [ca-path]" >&2; exit 2 ;;
esac

if [[ "${EUID}" -ne 0 ]]; then
  echo "This installer must run with sudo." >&2
  exit 1
fi

test -s "${ca_source}"
install -m 0644 "${ca_source}" /usr/local/share/ca-certificates/srt-platform-root-ca.crt
update-ca-certificates

# shellcheck source=dxfa-hosts.sh
source "$(dirname "${BASH_SOURCE[0]}")/dxfa-hosts.sh"
ensure_dxfa_hosts

if [[ "${profile}" == "worker" ]]; then
  install -d -m 0755 /etc/docker/certs.d/registry.digitaltransformation-fa.srt
  install -m 0644 "${ca_source}" /etc/docker/certs.d/registry.digitaltransformation-fa.srt/ca.crt
  if systemctl list-unit-files docker.service >/dev/null 2>&1; then
    systemctl restart docker
  fi
fi

if [[ "${profile}" == "edge" ]] && systemctl list-unit-files edge-agent.service >/dev/null 2>&1; then
  systemctl restart edge-agent
fi

if command -v curl >/dev/null 2>&1; then
  curl --fail --silent --show-error https://tianyan.ai/api/ai/health >/dev/null
elif command -v wget >/dev/null 2>&1; then
  wget --quiet --output-document=/dev/null https://tianyan.ai/api/ai/health
elif command -v python3 >/dev/null 2>&1; then
  # Jetson images ship python3 but not always curl/wget.
  python3 -c 'import urllib.request; urllib.request.urlopen("https://tianyan.ai/api/ai/health", timeout=10)'
else
  echo "Neither curl, wget nor python3 is available; cannot verify AI health." >&2
  exit 1
fi

if [[ "${profile}" == "worker" ]] && command -v docker >/dev/null 2>&1; then
  docker pull registry.digitaltransformation-fa.srt/nginx:alpine >/dev/null
fi

echo "Certificate installation verified for ${profile} on $(hostname)."
