# Shared by install-cert-linux.sh and the Jetson Edge installer: make the
# internal service and host aliases resolve on a Linux host without internal DNS
# (an Edge whose resolver times out on ai.dxfa.srt cannot heartbeat).
# Source this file, then call ensure_dxfa_hosts as root.
# DXFA_HOSTS_FILE overrides /etc/hosts for tests.

DXFA_HOST_ENTRIES=(
  # Keep existing service names during the transition; new host names are aliases.
  "192.168.100.9 ai.dxfa.srt"
  "192.168.100.9 backend.dxfa.srt"
  "192.168.100.9 iam.dxfa.srt"
  "192.168.100.9 llm.dxfa.srt"
  "192.168.100.7 git.dxfa.srt"
  "192.168.100.24 registry.dxfa.srt"
  "192.168.100.9 tianyan.ai"
  "192.168.100.9 digitaltransformation-fa.srt"
  "192.168.100.7 git.digitaltransformation-fa.srt"
  "192.168.100.24 registry.digitaltransformation-fa.srt"
  "192.168.100.4 db.tianyan.ai"
  "192.168.100.5 core.tianyan.ai"
  "192.168.100.6 frontend.digitaltransformation-fa.srt"
  "192.168.100.10 nas.tianyan.ai"
  "192.168.100.9 backend.digitaltransformation-fa.srt"
  "192.168.100.13 agent.tianyan.ai"
  "192.168.100.14 lot.digitaltransformation-fa.srt"
  "192.168.100.9 test.digitaltransformation-fa.srt"
  "192.168.100.9 peeko.ai"
  "192.168.100.9 admin-digitaltransformation-fa.srt"
  "192.168.100.9 ragflow.digitalx.srt"
  "192.168.100.9 bifrost.digitalx.srt"
  "192.168.100.9 ant-queen.digitalx.srt"
  "192.168.100.9 key-portal.digitalx.srt"
  "192.168.100.9 coolify.digitalx.srt"
  "192.168.100.9 home.digitalx.srt"
  "192.168.100.3 sso.digitalx.srt"
  "192.168.100.7 git.digitalx.srt"
  "192.168.100.24 nexus.digitalx.srt"
  "192.168.100.24 registry.digitalx.srt"
)

# Replace any existing line for the name, unless it already resolves to the
# expected address (then leave the host's own DNS/hosts setup alone).
ensure_dxfa_resolution() {
  local ip="$1" domain="$2" hosts_file="${DXFA_HOSTS_FILE:-/etc/hosts}" resolved=""
  if [[ -z "${DXFA_HOSTS_FILE:-}" ]]; then
    # A missing entry is the normal case; with pipefail getent's exit 2 would
    # abort the caller, so turn "not found" into an empty result.
    resolved="$(getent ahostsv4 "${domain}" 2>/dev/null | awk 'NR == 1 { print $1 }' || true)"
  else
    resolved="$(awk -v d="${domain}" '$1 !~ /^#/ { for (i = 2; i <= NF; i++) if ($i == d) { print $1; exit } }' "${hosts_file}")"
  fi
  if [[ "${resolved}" == "${ip}" ]]; then
    return 0
  fi
  # Only live lines: a commented-out mapping is the admin's note, not ours to delete.
  sed -i "/^[^#]*[[:space:]]${domain//./\\.}\([[:space:]]\|$\)/d" "${hosts_file}"
  printf '%s %s\n' "${ip}" "${domain}" >>"${hosts_file}"
  echo "hosts: ${domain} -> ${ip}"
}

ensure_dxfa_hosts() {
  local entry
  for entry in "${DXFA_HOST_ENTRIES[@]}"; do
    ensure_dxfa_resolution ${entry}
  done
}

