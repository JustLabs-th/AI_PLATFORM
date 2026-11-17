#!/bin/bash
# Explicit, local, one-time bootstrap for devices without the signed bundle updater.
set -euo pipefail
if [[ $# != 4 || $EUID != 0 ]]; then
  echo 'Usage: sudo bash bootstrap-edge-updates.sh TRUSTED_AGENT BUNDLE SIGNATURE RUNTIME_FINGERPRINT' >&2
  exit 2
fi
HERE=$(cd -- "$(dirname -- "$0")" && pwd)
AGENT=$(realpath -- "$1")
BUNDLE=$(realpath -- "$2")
SIGNATURE=$(realpath -- "$3")
FINGERPRINT=$4
[[ $(uname -m) == aarch64 ]]
[[ -f "$HERE/edge-agent-update-guard.sh" ]]
[[ -f /etc/systemd/system/edge-agent.service ]]
[[ -x /usr/local/bin/edge-agent && -x /usr/local/bin/ai-edge-ingest-manager ]]
# All signature, pair hashes, version and fingerprint checks precede mutation.
"$AGENT" --verify-update-bundle "$BUNDLE" "$SIGNATURE" "$FINGERPRINT"
BACKUP=$(mktemp -d /var/lib/edge-agent/bootstrap-XXXXXXXX)
chmod 700 "$BACKUP"
cp -a /etc/systemd/system/edge-agent.service "$BACKUP/edge-agent.service"
if [[ -e /usr/local/bin/edge-agent-update-guard ]]; then
  cp -a /usr/local/bin/edge-agent-update-guard "$BACKUP/edge-agent-update-guard"
fi
install -o root -g root -m 0755 "$HERE/edge-agent-update-guard.sh" /usr/local/bin/edge-agent-update-guard
python3 - <<'PY'
import os, pathlib, tempfile
path=pathlib.Path('/etc/systemd/system/edge-agent.service')
lines=path.read_text().splitlines()
lines=[line for line in lines if not line.startswith('RestartForceExitStatus=') and
       not (line.startswith('ExecStartPre=') and 'edge-agent-update-guard' in line)]
index=lines.index('[Service]')+1
lines[index:index]=['ExecStartPre=/usr/local/bin/edge-agent-update-guard', 'RestartForceExitStatus=75']
fd,name=tempfile.mkstemp(dir=path.parent,prefix='.edge-unit-')
with os.fdopen(fd,'w') as out:
    out.write('\n'.join(lines)+'\n');out.flush();os.fchmod(out.fileno(),0o644);os.fsync(out.fileno())
os.replace(name,path)
PY
systemctl daemon-reload
systemctl stop edge-agent
# If installation fails, commitBundle restores both files. Always restart via guard.
trap 'systemctl start edge-agent' EXIT
"$AGENT" --install-update-bundle "$BUNDLE" "$SIGNATURE" "$FINGERPRINT"
systemctl start edge-agent
trap - EXIT
echo "Bootstrap started; retained configuration and identity. Unit backup: $BACKUP"
echo 'Allow two minutes of stable native operation, then check update_status in Edge Registry.'
