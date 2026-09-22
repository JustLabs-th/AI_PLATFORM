#!/usr/bin/env bash
set -Eeuo pipefail

agent_source="${1:-/tmp/edge-agent-1.9.18}"
runtime_source="${2:-/tmp/ai-edge-ingest-manager-1.9.18}"
agent_target=/usr/local/bin/edge-agent
runtime_target=/usr/local/bin/ai-edge-ingest-manager
dropin_dir=/etc/systemd/system/edge-agent.service.d
stamp="$(date +%Y%m%d%H%M%S)"
backup_dir="/var/backups/edge-agent-${stamp}"

expected_agent=ebd2ee8cc2c557c287caa5eb3673dc642025c3d2e3fa4c18375f1e4684d6a335
expected_runtime=96786452d35c0b2bc853da8a72849d6a748e45e3bceee200e0f69601228cb136

if [[ "${EUID}" -ne 0 ]]; then
  echo "run with sudo" >&2
  exit 1
fi

[[ "$(uname -m)" == aarch64 ]] || { echo "expected aarch64" >&2; exit 1; }
echo "${expected_agent}  ${agent_source}" | sha256sum -c -
echo "${expected_runtime}  ${runtime_source}" | sha256sum -c -

install -d -m 0700 "${backup_dir}"
cp -a "${agent_target}" "${backup_dir}/edge-agent"
cp -a "${runtime_target}" "${backup_dir}/ai-edge-ingest-manager"

rollback() {
  echo "upgrade failed; restoring ${backup_dir}" >&2
  install -m 0755 "${backup_dir}/edge-agent" "${agent_target}"
  install -m 0755 "${backup_dir}/ai-edge-ingest-manager" "${runtime_target}"
  systemctl daemon-reload
  systemctl restart edge-agent
}
trap rollback ERR

systemctl stop edge-agent
install -m 0755 "${agent_source}" "${agent_target}"
install -m 0755 "${runtime_source}" "${runtime_target}"
install -d -m 0755 "${dropin_dir}"
printf '%s\n' '[Service]' 'Environment=SINGLE_INGEST_V2=true' >"${dropin_dir}/20-single-ingest-v2.conf"
systemctl daemon-reload
systemctl start edge-agent
systemctl is-active --quiet edge-agent

installed_agent="$(sha256sum "${agent_target}" | awk '{print $1}')"
installed_runtime="$(sha256sum "${runtime_target}" | awk '{print $1}')"
[[ "${installed_agent}" == "${expected_agent}" ]]
[[ "${installed_runtime}" == "${expected_runtime}" ]]

trap - ERR
echo "Edge preview runtime upgraded; backup: ${backup_dir}"
systemctl --no-pager --full status edge-agent | sed -n '1,18p'
