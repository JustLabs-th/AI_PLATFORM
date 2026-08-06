#!/bin/bash
# Camera loss must not disturb shared decode or attached Workflow branches.
#
# The invariant under test: a reconnect replaces ONLY the upstream source bin.
# The encoded tee, the decoder, and every branch leg live at pipeline level and
# must survive untouched — a branch should see a gap in frames, never a
# teardown. If decode were rebuilt on each reconnect, every flaky camera would
# cost a hardware decoder re-init and a TensorRT-visible stream restart.
set -u
BUILD=${BUILD:-$(cd "$(dirname "$0")/../build" && pwd)}
PORT=${PORT:-8556}
OUT=/tmp/ingest-reconnect
rm -rf "$OUT"; mkdir -p "$OUT"

cleanup() {
  [ -n "${MGR_PID:-}" ] && kill "$MGR_PID" 2>/dev/null
  [ -n "${SRV_PID:-}" ] && kill "$SRV_PID" 2>/dev/null
  exec 3>&- 2>/dev/null
  wait 2>/dev/null
}
trap cleanup EXIT

start_server() {
  "$BUILD/ai-rtsp-test-server" --port $PORT --mounts 1 --fps 25 >>"$OUT/server.log" 2>&1 &
  SRV_PID=$!
}

FAILED=0
start_server
sleep 3

mkfifo "$OUT/ctl"
"$BUILD/ai-edge-ingest-manager" <"$OUT/ctl" >"$OUT/mgr.out" 2>"$OUT/mgr.err" &
MGR_PID=$!
exec 3>"$OUT/ctl"
sleep 2
send() { echo "$1" >&3; }
sessions() { ss -tnp 2>/dev/null | grep ESTAB | grep ":$PORT" | grep -c "pid=$MGR_PID," ; }

send "{\"op\":\"add_camera\",\"camera_key\":\"cam1\",\"uri\":\"rtsp://127.0.0.1:$PORT/cam1\",\"latency_ms\":200,\"source_id\":0}"
send '{"op":"add_branch","deployment_id":"dep-a","cameras":["cam1"]}'
sleep 8

BEFORE_LEGS=$(grep -c 'branch-dep-a-cam1' "$OUT/mgr.err" 2>/dev/null || true)
if [ "$(sessions)" = "1" ] && grep -q '"decoding":true' "$OUT/mgr.out"; then
  echo "PASS  baseline: 1 RTSP session, decode running"
else
  echo "FAIL  baseline never reached"; FAILED=1
fi

echo "--- killing the camera ---"
kill "$SRV_PID" 2>/dev/null; wait "$SRV_PID" 2>/dev/null; SRV_PID=
sleep 12
if grep -q '"state":"reconnecting"' "$OUT/mgr.out"; then
  echo "PASS  camera loss detected, source entered reconnecting"
else
  echo "FAIL  camera loss was not detected"; FAILED=1
fi

echo "--- bringing the camera back ---"
start_server
sleep 20

if [ "$(sessions)" = "1" ]; then echo "PASS  recovered to exactly 1 RTSP session"
else echo "FAIL  after recovery expected 1 session, got $(sessions)"; FAILED=1; fi

LAST=$(grep '"type":"ingest_stats"' "$OUT/mgr.out" | tail -1)
if echo "$LAST" | grep -q '"state":"streaming"' && echo "$LAST" | grep -q '"decoding":true'; then
  echo "PASS  streaming and decoding again after reconnect"
else
  echo "FAIL  not streaming/decoding after reconnect: $LAST"; FAILED=1
fi
DEC_FPS=$(echo "$LAST" | grep -oE '"decode_fps":[0-9.]+' | cut -d: -f2)
if [ -n "$DEC_FPS" ] && [ "${DEC_FPS%.*}" -gt 0 ] 2>/dev/null; then
  echo "PASS  decoder producing frames after reconnect (decode_fps=$DEC_FPS)"
else
  echo "FAIL  decoder produced no frames after reconnect (decode_fps=${DEC_FPS:-none})"; FAILED=1
fi

# The core assertion: decode was built once, for the camera's whole lifetime.
BUILDS=$(grep -c 'shared decode ready' "$OUT/mgr.err")
RELEASES=$(grep -c 'shared decode released' "$OUT/mgr.err")
if [ "$BUILDS" = "1" ] && [ "$RELEASES" = "0" ]; then
  echo "PASS  reconnect did not rebuild decode (built=$BUILDS released=$RELEASES)"
else
  echo "FAIL  decode was disturbed by the reconnect (built=$BUILDS released=$RELEASES)"; FAILED=1
fi
if grep -q 'branch leg attach failed\|deferred branch attach failed' "$OUT/mgr.err"; then
  echo "FAIL  a branch leg was lost across the reconnect"; FAILED=1
else
  echo "PASS  branch leg survived the reconnect"
fi

LEAKS=$(cat "$OUT/mgr.out" "$OUT/mgr.err" | grep -aoE 'rtsp://[^ "]*' | grep -v '^rtsp://<redacted>$')
if [ -n "$LEAKS" ]; then echo "FAIL  raw RTSP URI leaked"; FAILED=1
else echo "PASS  no raw RTSP URI in any output"; fi

send '{"op":"shutdown"}'
sleep 2
echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
