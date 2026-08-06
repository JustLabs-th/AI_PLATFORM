#!/bin/bash
# Single-ingest socket-count proof against synthetic RTSP cameras.
#
# Proves the invariants that cannot be unit-tested: a camera_key opens exactly
# one upstream RTSP session no matter how many Workflows reference it, branch
# attach/detach never changes that count, and no RTSP URI reaches any output.
# Uses ai-rtsp-test-server on loopback so a bench device with no camera LAN
# can still run it.
#
#   BUILD=/path/to/build tools/verify_single_ingest.sh
set -u
BUILD=${BUILD:-$(cd "$(dirname "$0")/../build" && pwd)}
PORT=${PORT:-8554}
OUT=/tmp/ingest-verify
rm -rf "$OUT"; mkdir -p "$OUT"

cleanup() {
  [ -n "${MGR_PID:-}" ] && kill "$MGR_PID" 2>/dev/null
  [ -n "${SRV_PID:-}" ] && kill "$SRV_PID" 2>/dev/null
  [ -n "${CTL_FD:-}" ] && exec 3>&- 2>/dev/null
  wait 2>/dev/null
}
trap cleanup EXIT

"$BUILD/ai-rtsp-test-server" --port $PORT --mounts 2 --fps 25 >"$OUT/server.log" 2>&1 &
SRV_PID=$!
sleep 3
if ! kill -0 $SRV_PID 2>/dev/null; then echo "FAIL: test server did not start"; cat "$OUT/server.log"; exit 1; fi

mkfifo "$OUT/ctl"
"$BUILD/ai-edge-ingest-manager" <"$OUT/ctl" >"$OUT/mgr.out" 2>"$OUT/mgr.err" &
MGR_PID=$!
exec 3>"$OUT/ctl"; CTL_FD=1
sleep 2

send() { echo "$1" >&3; }
# Count ESTABLISHED sockets the ingest process holds to the RTSP server port.
count() { ss -tnp 2>/dev/null | grep ESTAB | grep ":$PORT" | grep -c "pid=$MGR_PID," ; }
check() {
  local label="$1" want="$2" got
  got=$(count)
  if [ "$got" = "$want" ]; then echo "PASS  $label: $got upstream RTSP session(s)"
  else echo "FAIL  $label: expected $want, got $got"; FAILED=1; fi
}
FAILED=0

send '{"op":"add_camera","camera_key":"cam1","uri":"rtsp://127.0.0.1:'"$PORT"'/cam1","latency_ms":200,"source_id":0}'
send '{"op":"add_camera","camera_key":"cam2","uri":"rtsp://127.0.0.1:'"$PORT"'/cam2","latency_ms":200,"source_id":1}'
sleep 8
check "2 cameras" 2

send '{"op":"add_camera","camera_key":"cam1","uri":"rtsp://127.0.0.1:'"$PORT"'/cam1","latency_ms":200,"source_id":0}'
sleep 4
check "duplicate add_camera cam1 (2nd Workflow referencing same camera)" 2

# Decode is lazy: with no branches yet, no camera may hold a decoder session.
check_decode() {
  local label="$1" want="$2" got
  got=$(grep '"type":"ingest_stats"' "$OUT/mgr.out" | tail -2 | grep -c '"decoding":true')
  if [ "$got" = "$want" ]; then echo "PASS  $label: $got camera(s) decoding"
  else echo "FAIL  $label: expected $want decoding, got $got"; FAILED=1; fi
}
check_decode "no branches yet -> no decoder session" 0

send '{"op":"add_branch","deployment_id":"dep-a","cameras":["cam1","cam2"]}'
send '{"op":"add_branch","deployment_id":"dep-b","cameras":["cam1"]}'
sleep 8
check "2 Workflow branches attached (3 legs)" 2
check_decode "3 legs over 2 cameras" 2
# The point of single ingest: cam1 carries two branches but decodes once. One
# nvv4l2decoder element per camera is the structural proof.
DEC=$(grep -c 'shared decode ready' "$OUT/mgr.err")
if [ "$DEC" = "2" ]; then echo "PASS  decode built once per camera (2 cameras, 2 decoders, 3 legs)"
else echo "FAIL  expected 2 decode chains, got $DEC"; FAILED=1; fi

send '{"op":"remove_branch","deployment_id":"dep-a"}'
sleep 6
check "after removing branch dep-a" 2
# cam1 still has dep-b, cam2 has nothing left: its decoder must be released.
check_decode "after removing dep-a (only cam1 still has a branch)" 1
REL=$(grep -c 'shared decode released' "$OUT/mgr.err")
if [ "$REL" -ge 1 ]; then echo "PASS  idle camera released its decoder ($REL release(s))"
else echo "FAIL  idle camera kept its decoder session"; FAILED=1; fi

send '{"op":"remove_camera","camera_key":"cam2"}'
sleep 4
check "after removing cam2" 1

echo "--- streaming stats (last tick per camera) ---"
grep '"type":"ingest_stats"' "$OUT/mgr.out" | tail -4
echo "--- branch states ---"
grep '"type":"branch_state"' "$OUT/mgr.out"
echo "--- URI leak check (stdout+stderr) ---"
# Exit status must come from the filter, not from head, or this never fails.
LEAKS=$(cat "$OUT/mgr.out" "$OUT/mgr.err" | grep -aoE 'rtsp://[^ "]*' | grep -v '^rtsp://<redacted>$')
if [ -n "$LEAKS" ]; then
  echo "FAIL  raw RTSP URI leaked:"; printf '%s\n' "$LEAKS" | head; FAILED=1
else
  echo "PASS  no raw RTSP URI in any output"
fi
# The camera path is the secret-bearing part; make sure it never appears at all.
if cat "$OUT/mgr.out" "$OUT/mgr.err" | grep -aq "127.0.0.1:$PORT"; then
  echo "FAIL  camera host:port appeared in output"; FAILED=1
else
  echo "PASS  camera host:port never appears in output"
fi

send '{"op":"shutdown"}'
sleep 2
echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
