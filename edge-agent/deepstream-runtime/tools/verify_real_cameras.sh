#!/bin/bash
# Phase 2 exit criterion against TWO REAL cameras: two Workflows share cam-1
# while cam-1 stays a single RTSP session and a single decode.
#
# The synthetic ai-rtsp-test-server cannot stand in for this: it is loopback
# (no jitter, no clock drift), constant-bitrate, and 720p. Real cameras bring
# GOP structure, VBR, and 2560x1440 surfaces that actually pressure the NVMM
# pool. Run both — the synthetic suite proves counts deterministically, this
# proves the counts still hold against real hardware.
#
#   C1=<camera-ip> C2=<camera-ip> tools/verify_real_cameras.sh
set -u
BIN=${BIN:-/usr/local/bin/ai-edge-ingest-manager}
C1=${C1:?set C1 to the first camera IP}
C2=${C2:?set C2 to the second camera IP}
OUT=/tmp/twocam
rm -rf "$OUT"; mkdir -p "$OUT"

cleanup() { [ -n "${MGR:-}" ] && kill "$MGR" 2>/dev/null; exec 3>&- 2>/dev/null; wait 2>/dev/null; }
trap cleanup EXIT

mkfifo "$OUT/ctl"
$BIN <"$OUT/ctl" >"$OUT/mgr.out" 2>"$OUT/mgr.err" &
MGR=$!
exec 3>"$OUT/ctl"
sleep 2
send() { echo "$1" >&3; }
sess() { ss -tnp 2>/dev/null | grep ESTAB | grep ":554" | grep -c "pid=$MGR," ; }
sess_of() { ss -tnp 2>/dev/null | grep ESTAB | grep "$1:554" | grep -c "pid=$MGR," ; }
decoders() { grep -c 'shared decode ready' "$OUT/mgr.err"; }
FAILED=0
ck() { if [ "$2" = "$3" ]; then echo "PASS  $1: $2"; else echo "FAIL  $1: expected $3, got $2"; FAILED=1; fi; }

send "{\"op\":\"add_camera\",\"camera_key\":\"cam-1\",\"uri\":\"rtsp://$C1:554/profile1\",\"latency_ms\":200,\"source_id\":0}"
send "{\"op\":\"add_camera\",\"camera_key\":\"cam-2\",\"uri\":\"rtsp://$C2:554/profile1\",\"latency_ms\":200,\"source_id\":1}"
sleep 12
ck "2 real cameras -> upstream sessions" "$(sess)" 2
ck "decoders while no branch attached" "$(decoders)" 0

# dep-a watches both cameras; dep-b watches cam-1 as well. cam-1 therefore
# carries two Workflows and must still be one session and one decode.
send '{"op":"add_branch","deployment_id":"dep-a","cameras":["cam-1","cam-2"]}'
send '{"op":"add_branch","deployment_id":"dep-b","cameras":["cam-1"]}'
sleep 25
ck "3 legs over 2 cameras -> upstream sessions" "$(sess)" 2
ck "cam-1 sessions (2 Workflows on it)" "$(sess_of $C1)" 1
ck "decoders (one per camera, not per Workflow)" "$(decoders)" 2

echo "--- per-camera stats ---"
grep '"type":"ingest_stats"' "$OUT/mgr.out" | tail -2
echo "--- drop check: decode_fps must track fps ---"
grep '"type":"ingest_stats"' "$OUT/mgr.out" | tail -2 | \
  python3 -c "
import sys, json
ok = True
for line in sys.stdin:
    s = json.loads(line)
    fps, dec = s.get('fps', 0), s.get('decode_fps', 0)
    good = fps > 0 and abs(fps - dec) <= max(2.0, fps * 0.1)
    ok &= good
    print(('PASS  ' if good else 'FAIL  ') + f\"{s['camera_key']}: fps={fps} decode_fps={dec} ({s['kbps']:.0f} kbps)\")
sys.exit(0 if ok else 1)
" || FAILED=1

echo "--- one Workflow leaves, the other must be untouched ---"
send '{"op":"remove_branch","deployment_id":"dep-b"}'
sleep 10
ck "sessions after dep-b left" "$(sess)" 2
ck "cam-1 still decoding for dep-a" "$(grep -c 'shared decode released' "$OUT/mgr.err")" 0
LAST1=$(grep '"camera_key":"cam-1"' "$OUT/mgr.out" | tail -1)
echo "$LAST1" | grep -q '"decoding":true' && echo "PASS  cam-1 decode survived its sibling Workflow leaving" \
  || { echo "FAIL  cam-1 stopped decoding"; FAILED=1; }

echo "--- URI leak ---"
if grep -aqE "$C1|$C2" "$OUT/mgr.out" "$OUT/mgr.err"; then echo "FAIL  camera address leaked"; FAILED=1
else echo "PASS  neither camera address appears in any output"; fi

send '{"op":"shutdown"}'
sleep 2
echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
