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

ensure_resolution() {
  local ip="$1"
  local domain="$2"
  local resolved
  # A missing DNS/hosts entry is the normal migration case. With pipefail,
  # getent exits 2 and would abort the installer before it can add the entry,
  # so explicitly turn "not found" into an empty result.
  resolved="$(getent ahostsv4 "${domain}" 2>/dev/null | awk 'NR == 1 { print $1 }' || true)"
  if [[ "${resolved}" == "${ip}" ]]; then
    return
  fi
  sed -i "/[[:space:]]${domain//./\.}\([[:space:]]\|$\)/d" /etc/hosts
  printf '%s %s\n' "${ip}" "${domain}" >> /etc/hosts
}

ensure_resolution 192.168.100.9 ai.dxfa.srt
ensure_resolution 192.168.100.7 git.dxfa.srt
ensure_resolution 192.168.100.24 registry.dxfa.srt

if [[ "${profile}" == "worker" ]]; then
  install -d -m 0755 /etc/docker/certs.d/registry.dxfa.srt
  install -m 0644 "${ca_source}" /etc/docker/certs.d/registry.dxfa.srt/ca.crt
  if systemctl list-unit-files docker.service >/dev/null 2>&1; then
    systemctl restart docker
  fi
fi

if [[ "${profile}" == "edge" ]] && systemctl list-unit-files edge-agent.service >/dev/null 2>&1; then
  systemctl restart edge-agent
fi

if command -v curl >/dev/null 2>&1; then
  curl --fail --silent --show-error https://ai.dxfa.srt/api/ai/health >/dev/null
elif command -v wget >/dev/null 2>&1; then
  wget --quiet --output-document=/dev/null https://ai.dxfa.srt/api/ai/health
else
  echo "Neither curl nor wget is available; cannot verify AI health." >&2
  exit 1
fi

if [[ "${profile}" == "worker" ]] && command -v docker >/dev/null 2>&1; then
  docker pull registry.dxfa.srt/nginx:alpine >/dev/null
fi

echo "Certificate installation verified for ${profile} on $(hostname)."
