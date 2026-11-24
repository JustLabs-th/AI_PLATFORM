#!/usr/bin/env bash
# Replaces /usr/local/bin/edge-agent on a Jetson with a staged Go agent binary (no bundle, no native runtime).
# Run ON the device as the `edge` user; sudo asks for that user's password once.
#
#   scp artifacts/edge-agent-linux-arm64-<ver> deploy/upgrade-edge-agent-binary.sh edge@<ip>:/tmp/
#   ssh -t edge@<ip> 'bash /tmp/upgrade-edge-agent-binary.sh /tmp/edge-agent-linux-arm64-<ver> <sha256>'
#
# Safety rules, learned from two false rollbacks on 2026-11-24:
#   1. The health check is first run against the agent that is ALREADY running. If it cannot pass for the
#      current, healthy agent, the script stops before touching anything (a broken check must never be
#      allowed to roll back a good release).
#   2. The local API is behind a login, so "up" means the web server answers 200/401/403 (not `curl -f`).
#      curl is used when present; otherwise a plain TCP request is made with bash.
#   3. On failure it prints diagnostics (while the new agent is still running) and only then rolls back.
# Whether the Edge heartbeats to the platform is checked from the server side afterwards.
set -euo pipefail

NEW="${1:?usage: upgrade-edge-agent-binary.sh <binary> <sha256>}"
WANT="${2:?usage: upgrade-edge-agent-binary.sh <binary> <sha256>}"
BIN=/usr/local/bin/edge-agent
PORT=9090
PREV=""

[ "$(uname -m)" = "aarch64" ] || { echo "not an aarch64 device" >&2; exit 1; }
[ -f "$NEW" ] || { echo "binary not found: $NEW" >&2; exit 1; }
GOT="$(sha256sum "$NEW" | cut -d' ' -f1)"
[ "$GOT" = "$WANT" ] || { echo "checksum mismatch: refusing to install" >&2; exit 1; }
[ -x "$BIN" ] || { echo "$BIN is missing; this script upgrades an existing install only" >&2; exit 1; }

http_code() {
  if command -v curl >/dev/null 2>&1; then
    curl -s -o /dev/null -m 3 -w '%{http_code}' "http://127.0.0.1:$PORT/api/status" 2>/dev/null || true
  else
    timeout 4 bash -c "exec 3<>/dev/tcp/127.0.0.1/$PORT && printf 'GET /api/status HTTP/1.0\r\nHost: localhost\r\n\r\n' >&3 && head -n1 <&3" 2>/dev/null | awk '{print $2}' || true
  fi
}
serving() { case "$(http_code)" in 200|401|403) return 0 ;; *) return 1 ;; esac; }
main_pid() { systemctl show -p MainPID --value edge-agent; }

diagnostics() {
  echo "---- diagnostics ($(date +%T)) ----" >&2
  echo "unit: $(systemctl is-active edge-agent 2>&1 || true)  type: $(systemctl show -p Type --value edge-agent 2>&1)  pid: $(main_pid)" >&2
  echo "curl: $(command -v curl || echo MISSING)  local API http code: '$(http_code)'" >&2
  echo "listening on :$PORT: $(ss -ltn "sport = :$PORT" 2>&1 | tail -n +2 | wc -l) socket(s)" >&2
  sudo journalctl -u edge-agent --since "-3min" --no-pager 2>/dev/null \
    | grep -E "starting edge-agent|\[web\]|WEB_PASSWORD|panic|fatal|FATAL|bind|address already" | tail -n 12 | cut -c1-200 >&2 || true
  echo "------------------------------------" >&2
}

echo "== pre-check: the running agent must pass the same health check"
if ! systemctl is-active --quiet edge-agent || ! serving; then
  echo "the currently running agent does NOT pass the health check; nothing was changed." >&2
  diagnostics
  exit 1
fi
echo "   current agent: active, local API answered HTTP $(http_code)"

sudo -n true 2>/dev/null || sudo -v   # passwordless sudo (non-interactive ssh) skips the prompt
PREV="$BIN.previous.$(date +%Y%m%d%H%M%S)"
echo "== backing up the running binary to $PREV"
sudo cp -p "$BIN" "$PREV"
echo "== installing"
sudo install -m 0755 "$NEW" "$BIN"
echo "== restarting edge-agent"
sudo systemctl restart edge-agent

ok=0
for _ in $(seq 1 30); do
  sleep 2
  if systemctl is-active --quiet edge-agent && serving; then ok=1; break; fi
done
if [ "$ok" = 1 ]; then
  pid_before="$(main_pid)"
  echo "== up (pid $pid_before); watching 15 s for a crash loop"
  sleep 15
  if ! systemctl is-active --quiet edge-agent || [ "$(main_pid)" != "$pid_before" ] || ! serving; then ok=0; fi
fi
if [ "$ok" != 1 ]; then
  echo "== edge-agent did not come up and stay up" >&2
  diagnostics
  echo "== rolling back to $PREV" >&2
  sudo install -m 0755 "$PREV" "$BIN"
  sudo systemctl restart edge-agent
  exit 1
fi

echo "== edge-agent is up and stable (local status API answered HTTP $(http_code))"
systemctl show -p ActiveEnterTimestamp -p NRestarts edge-agent
echo "previous binary kept at $PREV (restore: sudo install -m 0755 $PREV $BIN && sudo systemctl restart edge-agent)"
