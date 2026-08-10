#!/bin/bash
# Phase 5: shared WebRTC preview off the encoded tee.
#
# The exit criterion is "multiple viewers do not add upstream RTSP connections",
# and that is what v1 got wrong: it spawned one ffmpeg per viewer, each opening
# its own session to the camera. So every case here counts the manager's
# ESTABLISHED sockets to the camera while viewers come and go.
#
# Frames, not connection state, decide PASS. ICE can complete and DTLS can hand
# shake while zero video is delivered — that is exactly what a broken preview
# looks like, so webrtc_test_viewer.py decodes the stream and counts frames.
#
#   tools/verify_webrtc_preview.sh          # synthetic camera, no LAN needed
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
BUILD=${BUILD:-$(cd "$HERE/../build" && pwd)}
BIN=${BIN:-$BUILD/ai-edge-ingest-manager}
CLIPS=${CLIPS:-$HOME/clips}
PORT=${PORT:-8670}
OUT=/tmp/webrtc-preview-verify
rm -rf "$OUT"; mkdir -p "$OUT"
FAILED=0
ck() { if [ "$2" = "$3" ]; then echo "PASS  $1: $2"; else echo "FAIL  $1: expected $3, got $2"; FAILED=1; fi; }

"$BUILD/ai-rtsp-test-server" --port "$PORT" --mounts 1 --file "$CLIPS/traffic.h264" \
  >"$OUT/srv.log" 2>&1 &
SRV=$!
sleep 4

mkfifo "$OUT/ctl"
$BIN <"$OUT/ctl" >"$OUT/out" 2>"$OUT/err" &
MGR=$!
sleep 2
exec 3>"$OUT/ctl"
echo "{\"op\":\"add_camera\",\"camera_key\":\"cam-p\",\"uri\":\"rtsp://127.0.0.1:$PORT/cam1\",\"latency_ms\":200,\"source_id\":0}" >&3
sleep 8

# Upstream sessions the manager itself holds to the camera. This is the number
# that must not move no matter how many people are watching.
sess() { ss -tnp 2>/dev/null | grep ESTAB | grep "127.0.0.1:$PORT" | grep -c "pid=$MGR,"; }
BASE=$(sess)
ck "upstream sessions before any viewer" "$BASE" 1

# One viewer per background process, each writing its answer/ICE back into the
# manager's control fifo and reading the manager's status stream.
start_viewer() { # $1=session id
  local sid=$1
  ( tail -f -n +1 "$OUT/out" | python3 "$HERE/webrtc_test_viewer.py" --session "$sid" \
      --seconds 22 --min-frames 10 >>"$OUT/ctl" 2>"$OUT/viewer-$sid.log"
    echo $? >"$OUT/viewer-$sid.rc" ) &
  sleep 1
  echo "{\"op\":\"start_preview\",\"session_id\":\"$sid\",\"camera_key\":\"cam-p\"}" >&3
}

echo "--- one viewer: media actually decodes ---"
start_viewer s1
sleep 25
RC1=$(cat "$OUT/viewer-s1.rc" 2>/dev/null || echo 1)
ck "viewer 1 decoded the preview" "$RC1" 0
echo "      $(grep -E 'FRAMES|ICE_STATE' "$OUT/viewer-s1.log" | tr '\n' ' ')"
ck "upstream sessions with 1 viewer" "$(sess)" "$BASE"

echo "--- three concurrent viewers: still one upstream session ---"
start_viewer s2
start_viewer s3
start_viewer s4
sleep 12
DURING=$(sess)
ck "upstream sessions with 3 viewers" "$DURING" "$BASE"
LEGS=$(grep -c "preview session .* attached" "$OUT/err")
[ "$LEGS" -ge 4 ] && echo "PASS  every viewer got its own preview leg ($LEGS attached)" \
  || { echo "FAIL  expected 4 preview legs, saw $LEGS"; FAILED=1; }
sleep 14
for s in s2 s3 s4; do
  ck "viewer $s decoded the preview" "$(cat "$OUT/viewer-$s.rc" 2>/dev/null || echo 1)" 0
done

echo "--- camera keeps streaming after every viewer leaves ---"
for s in s1 s2 s3 s4; do echo "{\"op\":\"stop_preview\",\"session_id\":\"$s\"}" >&3; done
sleep 5
ck "upstream sessions after all viewers left" "$(sess)" "$BASE"
STATE=$(grep '"type":"ingest_stats"' "$OUT/out" | tail -1 | grep -oE '"state":"[a-z]+"')
ck "camera state after viewer churn" "$STATE" '"state":"streaming"'
FPS=$(grep '"type":"ingest_stats"' "$OUT/out" | tail -1 | grep -oE '"fps":[0-9.]+' | cut -d: -f2)
if awk "BEGIN{exit !($FPS > 1)}"; then
  echo "PASS  camera still delivering frames after viewer churn (fps=$FPS)"
else
  echo "FAIL  camera fps collapsed to $FPS after viewer churn"; FAILED=1
fi

echo "--- a viewer that vanishes without saying goodbye ---"
# The common real case: a browser tab is closed, so no stop arrives and the
# peer connection just dies. The camera must not care.
start_viewer s5
sleep 8
pkill -f "webrtc_test_viewer.py --session s5" 2>/dev/null
sleep 8
if kill -0 "$MGR" 2>/dev/null; then echo "PASS  manager survived an abandoned viewer"
else echo "FAIL  manager died when a viewer vanished"; FAILED=1; fi
ck "upstream sessions after an abandoned viewer" "$(sess)" "$BASE"
echo "{\"op\":\"stop_preview\",\"session_id\":\"s5\"}" >&3
sleep 2

echo "--- teardown is clean ---"
if grep -aiqE "CRITICAL|assertion" "$OUT/err"; then
  echo "FAIL  preview teardown produced a GLib/GStreamer assertion"
  grep -aiE "CRITICAL|assertion" "$OUT/err" | head -3
  FAILED=1
else
  echo "PASS  no assertions across the whole run"
fi

echo "--- no URI or camera address leaks (SDP included) ---"
# SDP is relayed verbatim to the browser, so it is a new place a URI could
# escape to — worth asserting separately from ordinary log output.
if grep -aq "rtsp://127.0.0.1" "$OUT/out" "$OUT/err" 2>/dev/null; then
  echo "FAIL  an RTSP URI reached the status or log stream"; FAILED=1
else
  echo "PASS  no RTSP URI in status or logs"
fi

echo '{"op":"shutdown"}' >&3
sleep 2
exec 3>&-
kill "$SRV" "$MGR" 2>/dev/null
pkill -f webrtc_test_viewer.py 2>/dev/null
wait 2>/dev/null

# --- H.265: the browser cannot decode it, so the Edge must transcode ----------
#
# Separate manager and camera because this exercises a different topology
# entirely: the viewer taps a shared H.264 tee fed by NVDEC + NVENC, not the
# camera's own encoded tee. The point of the shared tee is that the second and
# third viewer cost nothing extra, so this counts encoder legs, not just frames.
echo "--- H.265 camera: transcoded once, shared by every viewer ---"
H265=$OUT/h265
mkdir -p "$H265"
HPORT=$((PORT + 1))
"$BUILD/ai-rtsp-test-server" --port "$HPORT" --mounts 1 --file "$CLIPS/traffic.h265" \
  >"$H265/srv.log" 2>&1 &
HSRV=$!
sleep 4
mkfifo "$H265/ctl"
$BIN <"$H265/ctl" >"$H265/out" 2>"$H265/err" &
HMGR=$!
sleep 2
exec 4>"$H265/ctl"
echo "{\"op\":\"add_camera\",\"camera_key\":\"cam-h\",\"uri\":\"rtsp://127.0.0.1:$HPORT/cam1\",\"latency_ms\":200,\"source_id\":0}" >&4
sleep 8

CODEC=$(grep '"type":"ingest_stats"' "$H265/out" | tail -1 | grep -oE '"codec":"[a-z0-9]+"')
ck "test camera really is H.265" "$CODEC" '"codec":"h265"'

for sid in h1 h2; do
  ( tail -f -n +1 "$H265/out" | python3 "$HERE/webrtc_test_viewer.py" --session "$sid" \
      --seconds 22 --min-frames 10 >>"$H265/ctl" 2>"$H265/viewer-$sid.log"
    echo $? >"$H265/viewer-$sid.rc" ) &
  sleep 1
  echo "{\"op\":\"start_preview\",\"session_id\":\"$sid\",\"camera_key\":\"cam-h\"}" >&4
done
sleep 26

for sid in h1 h2; do
  ck "H.265 viewer $sid decoded an H.264 preview" "$(cat "$H265/viewer-$sid.rc" 2>/dev/null || echo 1)" 0
  echo "      $(grep -E 'FRAMES|ICE_STATE' "$H265/viewer-$sid.log" | tr '\n' ' ')"
done

# One transcode leg for two viewers is the claim; two would mean each viewer
# took its own NVENC session, which is what this design exists to avoid.
TRANSCODES=$(grep -c "preview transcode ready" "$H265/err")
ck "NVENC sessions used for 2 viewers" "$TRANSCODES" 1

HSESS=$(ss -tnp 2>/dev/null | grep ESTAB | grep "127.0.0.1:$HPORT" | grep -c "pid=$HMGR,")
ck "upstream sessions for a transcoded camera" "$HSESS" 1

# The encoder and decoder must be handed back when the audience leaves —
# otherwise an H.265 camera silently holds hardware for the process lifetime.
for sid in h1 h2; do echo "{\"op\":\"stop_preview\",\"session_id\":\"$sid\"}" >&4; done
sleep 4
grep -q "preview transcode stopped" "$H265/err" \
  && echo "PASS  transcode released after the last viewer left" \
  || { echo "FAIL  transcode still running with no viewers"; FAILED=1; }

if grep -aiqE "CRITICAL|assertion" "$H265/err"; then
  echo "FAIL  H.265 preview produced a GLib/GStreamer assertion"; FAILED=1
else
  echo "PASS  no assertions on the H.265 path"
fi

echo '{"op":"shutdown"}' >&4
sleep 2
exec 4>&-
kill "$HSRV" "$HMGR" 2>/dev/null
pkill -f webrtc_test_viewer.py 2>/dev/null
wait 2>/dev/null

echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
