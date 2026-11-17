#!/usr/bin/env bash
set -euo pipefail

registry_host="registry.digitaltransformation-fa.srt"
registry_ip="192.168.100.24"
ca_source="${1:-/tmp/srt-platform-root-ca.crt}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run with sudo: sudo bash $0 [root-ca-path]" >&2
  exit 1
fi

test -s "${ca_source}"
install -m 0644 "${ca_source}" /usr/local/share/ca-certificates/srt-platform-root-ca.crt
mkdir -p "/etc/docker/certs.d/${registry_host}"
install -m 0644 "${ca_source}" "/etc/docker/certs.d/${registry_host}/ca.crt"

sed -i "/[[:space:]]${registry_host//./\.}\([[:space:]]\|$\)/d" /etc/hosts
printf '%s %s\n' "${registry_ip}" "${registry_host}" >> /etc/hosts

update-ca-certificates
systemctl restart docker

getent hosts "${registry_host}"
curl --fail --silent --show-error "https://${registry_host}/v2/"
docker pull "${registry_host}/nginx:alpine"

echo "Registry trust verified on $(hostname)."
