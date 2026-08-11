#!/bin/bash
# Prove that a failed secondary model is isolated inside one multi-model
# Workflow. Uses a loopback RTSP server and a separate ingest-manager process,
# so production cameras and the systemd-managed runtime are untouched.
set -u

BIN=${BIN:-/usr/local/bin/ai-edge-ingest-manager}
SERVER=${SERVER:-/tmp/ai-edge-runtime-1.9.0-build/ai-rtsp-test-server}
PRIMARY_CONFIG=${PRIMARY_CONFIG:?set PRIMARY_CONFIG to a batch-2 detect nvinfer config}
SECONDARY_CONFIG=${SECONDARY_CONFIG:?set SECONDARY_CONFIG to a batch-2 pose nvinfer config}
PORT=${PORT:-18554}
OUT=$(mktemp -d /tmp/secondary-failure.XXXXXX)
FAILED=0

cleanup() {
  exec 3>&- 2>/dev/null || true
  [ -n "${MGR:-}" ] && kill "$MGR" 2>/dev/null || true
  [ -n "${RTSP:-}" ] && kill "$RTSP" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup EXIT

ck() {
  if [ "$2" = "$3" ]; then echo "PASS  $1: $2"
  else echo "FAIL  $1: expected $3, got $2"; FAILED=1; fi
}

"$SERVER" --port "$PORT" --mounts 2 --fps 15 >"$OUT/server.out" 2>"$OUT/server.err" &
RTSP=$!
sleep 2
mkfifo "$OUT/ctl"
AI_EDGE_TEST_FAULTS=1 "$BIN" <"$OUT/ctl" >"$OUT/mgr.out" 2>"$OUT/mgr.err" &
MGR=$!
exec 3>"$OUT/ctl"
send() { echo "$1" >&3; }

send "{\"op\":\"add_camera\",\"camera_key\":\"cam1\",\"uri\":\"rtsp://127.0.0.1:$PORT/cam1\",\"latency_ms\":100,\"source_id\":0}"
send "{\"op\":\"add_camera\",\"camera_key\":\"cam2\",\"uri\":\"rtsp://127.0.0.1:$PORT/cam2\",\"latency_ms\":100,\"source_id\":1}"
sleep 12

MULTI=$(printf '{"op":"add_branch","deployment_id":"multi","cameras":["cam1","cam2"],"models":[{"tool_key":"detector","task":"detect","stage":"primary","inference":{"config_path":"%s"}},{"tool_key":"pose","task":"pose","stage":"secondary","operate_on":"full_frame","trigger_model":"detector","trigger_classes":["never"],"activation_ms":5000,"inference":{"config_path":"%s"}}],"mux":{"width":640,"height":640}}' "$PRIMARY_CONFIG" "$SECONDARY_CONFIG")
SIBLING=$(printf '{"op":"add_branch","deployment_id":"sibling","cameras":["cam1","cam2"],"models":[{"tool_key":"detector","task":"detect","stage":"primary","inference":{"config_path":"%s"}}],"mux":{"width":640,"height":640}}' "$PRIMARY_CONFIG")
send "$MULTI"
send "$SIBLING"
sleep 25

send '{"op":"inject_secondary_failure","deployment_id":"multi","tool_key":"pose"}'
sleep 12

if kill -0 "$MGR" 2>/dev/null; then echo "PASS  manager survived secondary failure"
else echo "FAIL  manager exited"; FAILED=1; fi

SESSIONS=$(ss -tnp 2>/dev/null | grep ESTAB | grep "127.0.0.1:$PORT" | grep -c "pid=$MGR,")
ck "one upstream session per synthetic camera" "$SESSIONS" 2

python3 - "$OUT/mgr.out" <<'PY'
import json, sys
stats = {}
streaming = set()
for line in open(sys.argv[1], encoding="utf-8"):
    try:
        item = json.loads(line)
    except json.JSONDecodeError:
        continue
    if item.get("type") == "branch_stats":
        stats[item.get("deployment_id")] = item
    elif item.get("type") == "ingest_stats" and item.get("state") == "streaming":
        streaming.add(item.get("camera_key"))

multi = stats.get("multi", {})
sibling = stats.get("sibling", {})
models = {m.get("tool_key"): m for m in multi.get("models", [])}
primary = models.get("detector", {})
pose = models.get("pose", {})
sibling_models = sibling.get("models", [])
checks = {
    "both cameras still streaming": streaming == {"cam1", "cam2"},
    "multi primary still running": primary.get("state") == "running" and primary.get("fps", 0) > 0,
    "secondary alone failed": pose.get("state") == "failed" and "injected test failure" in pose.get("last_error", ""),
    "sibling primary still running": sibling.get("state") == "running" and bool(sibling_models) and sibling_models[0].get("fps", 0) > 0,
}
for name, ok in checks.items():
    print(("PASS  " if ok else "FAIL  ") + name)
if not all(checks.values()):
    sys.exit(1)
PY
[ $? -eq 0 ] || FAILED=1

send '{"op":"shutdown"}'
sleep 2
echo "RESULT: $([ "$FAILED" -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit "$FAILED"
