#!/usr/bin/env bash
# Install a checksum-verified Agent + native preview bundle, then decode real
# preview frames. A failed service/preview check restores BOTH previous binaries.
# Run: sudo bash /home/edge/edge-update-1.9.41/install.sh [camera-key] [--skip-preview]
set -Eeuo pipefail
[[ "${EUID}" -eq 0 ]] || { echo "Run with sudo bash" >&2; exit 1; }
bundle="$(cd -- "$(dirname -- "$0")" && pwd)"
camera_key="${1:-order-cam1}"
verification="${2:-required}"
[[ "${verification}" == required || "${verification}" == --skip-preview ]] || {
  echo "Unknown verification option: ${verification}" >&2; exit 1;
}
cd "${bundle}"
sha256sum -c SHA256SUMS
[[ "$(uname -m)" == aarch64 ]] || { echo "Expected ARM64 Jetson" >&2; exit 1; }
[[ -x /usr/local/bin/edge-agent && -x /usr/local/bin/ai-edge-ingest-manager ]]
systemctl is-active --quiet edge-agent
backup="/var/lib/edge-agent/backups/preview-1.9.41-$(date +%Y%m%d-%H%M%S)"
install -d -m 0700 "${backup}"
cp -p /usr/local/bin/edge-agent "${backup}/edge-agent"
cp -p /usr/local/bin/ai-edge-ingest-manager "${backup}/ai-edge-ingest-manager"
echo "Backup: ${backup}"
rollback() {
  trap - ERR
  echo "Update verification failed; restoring both previous binaries" >&2
  systemctl stop edge-agent || true
  for name in edge-agent ai-edge-ingest-manager; do
    install -m 0755 "${backup}/${name}" "/usr/local/bin/${name}.rollback"
    mv -f "/usr/local/bin/${name}.rollback" "/usr/local/bin/${name}"
  done
  systemctl start edge-agent
  exit 1
}
trap rollback ERR
systemctl stop edge-agent
for name in edge-agent ai-edge-ingest-manager; do
  install -m 0755 "${bundle}/${name}" "/usr/local/bin/${name}.new-1.9.41"
  mv -f "/usr/local/bin/${name}.new-1.9.41" "/usr/local/bin/${name}"
done
systemctl start edge-agent
# Wait for the Agent/runtime and saved camera configuration. An idle Edge has
# no ingest source until the preview test opens its shared camera session.
python3 - "${camera_key}" <<'PY'
import json, sys, time, urllib.request
for _ in range(30):
    try:
        with urllib.request.urlopen('http://127.0.0.1:9090/api/live/cameras', timeout=2) as response:
            status = json.load(response)
        if status.get('runtime_up') and any(
            c.get('key') == sys.argv[1]
            for c in status.get('cameras', [])
        ):
            break
    except Exception:
        pass
    time.sleep(3)
else:
    raise SystemExit('Agent/runtime or configured camera did not become ready')
PY
if [[ "${verification}" == --skip-preview ]]; then
  echo "Live preview verification explicitly skipped; camera media remains unverified"
else
  runuser -u "${SUDO_USER:-edge}" -- python3 "${bundle}/verify_local_preview.py" --camera "${camera_key}"
fi
systemctl is-active --quiet edge-agent
trap - ERR
echo "Edge Agent 1.9.41 and native preview installed (preview check: ${verification})"
