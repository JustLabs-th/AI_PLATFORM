#!/bin/sh
# EDGE_BUNDLE_GUARD_V1
# edge-agent-update-guard: systemd ExecStartPre hook for edge-agent.service.
#
# After a self-update the agent records the pending release in pending-update.env
# and exits with status 75 so systemd starts the new binary. This script runs before
# every start. It counts starts while an update is still unverified and restores the
# previous binary once the new release has crashed MAX_STARTS times without staying
# up long enough to clear the record (the agent clears it after running for 2 minutes).
#
# It is installed separately from the agent binary and is never replaced by an update,
# so a broken release cannot break its own rollback.

STATE_DIR="${UPDATE_STATE_DIR:-/var/lib/edge-agent}"
STATE="$STATE_DIR/pending-update.env"
BIN="${EDGE_AGENT_BIN:-/usr/local/bin/edge-agent}"
MAX_STARTS=3

# Bundle updates journal both executables. Never evaluate JSON or device values
# as shell. This helper is independent of the candidate Agent/native binaries.
if [ -f "$STATE_DIR/bundle-update.json" ]; then
  exec python3 - "$STATE_DIR" "$BIN" "${EDGE_NATIVE_BIN:-/usr/local/bin/ai-edge-ingest-manager}" <<'PY'
import json, os, pathlib, re, shutil, sys, tempfile
root, agent, native = map(pathlib.Path, sys.argv[1:])
journal = root / 'bundle-update.json'

def save(state):
    fd, name = tempfile.mkstemp(prefix='.bundle-state-', dir=root)
    try:
        with os.fdopen(fd, 'w') as out:
            json.dump(state, out)
            out.flush()
            os.fsync(out.fileno())
        os.replace(name, journal)
        sync(root)
    finally:
        if os.path.exists(name):
            os.unlink(name)

def sync(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)

def restore(source, target):
    fd, name = tempfile.mkstemp(prefix='.edge-rollback-', dir=target.parent)
    try:
        with os.fdopen(fd, 'wb') as out, source.open('rb') as inp:
            shutil.copyfileobj(inp, out)
            os.fchmod(out.fileno(), 0o755)
            out.flush()
            os.fsync(out.fileno())
        os.replace(name, target)
        sync(target.parent)
    finally:
        if os.path.exists(name):
            os.unlink(name)

try:
    if journal.stat().st_size > 4096:
        raise ValueError('invalid recovery record')
    state = json.loads(journal.read_text())
    request = state.get('request_id', '')
    if not re.fullmatch(r'[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', request):
        raise ValueError('invalid recovery identity')
    if not re.fullmatch(r'[0-9]+\.[0-9]+\.[0-9]+', state.get('version', '')):
        raise ValueError('invalid recovery version')
    incomplete = state.get('phase') == 'installing'
    if state.get('state') != 'installed_unverified' and not incomplete:
        sys.exit(0)
    state['starts'] = int(state.get('starts', 0)) + 1
    if incomplete or state['starts'] > 3:
        backup = root / 'update-backups' / request
        for name in ['edge-agent', 'ai-edge-ingest-manager']:
            if not (backup / name).is_file():
                raise ValueError('recovery binary missing')
        state['phase'] = 'installing'
        save(state)
        restore(backup / 'edge-agent', agent)
        restore(backup / 'ai-edge-ingest-manager', native)
        state.update(state='rolled_back', phase='complete',
                     error_code='interrupted_install' if incomplete else 'crash_loop')
        save(state)
        print('edge-update: restored both previous binaries')
    else:
        save(state)
except Exception:
    print('edge-update: recovery failed; refusing to start an unverified pair', file=sys.stderr)
    sys.exit(1)
PY
fi

[ -f "$STATE" ] || exit 0

# Values are written by the agent (validated semantic version and fixed paths).
VERSION=""
PREVIOUS=""
SINCE=0
STARTS=0
. "$STATE"

STARTS=$((STARTS + 1))

if [ "$STARTS" -gt "$MAX_STARTS" ]; then
  if [ -f "$PREVIOUS" ]; then
    if install -m 0755 "$PREVIOUS" "$BIN"; then
      rm -f "$STATE"
      echo "edge-agent-update-guard: release $VERSION failed $MAX_STARTS starts; restored $PREVIOUS"
    else
      echo "edge-agent-update-guard: could not restore $PREVIOUS" >&2
    fi
  else
    echo "edge-agent-update-guard: release $VERSION failed but no previous binary exists at $PREVIOUS" >&2
  fi
  exit 0
fi

printf 'VERSION=%s\nPREVIOUS=%s\nSINCE=%s\nSTARTS=%s\n' "$VERSION" "$PREVIOUS" "$SINCE" "$STARTS" >"$STATE.tmp" &&
  mv "$STATE.tmp" "$STATE"
exit 0
