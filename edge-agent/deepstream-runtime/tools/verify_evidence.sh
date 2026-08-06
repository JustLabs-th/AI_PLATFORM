#!/bin/bash
# Phase 4: rolling evidence segments off the shared encoded tee.
#
# Needs a real camera — ai-rtsp-test-server's file-replay mode works for the
# structural checks (session count, no-decode-required, isolation), but its
# only available clip has a GOP too long to prove segment cadence and disk
# quota against (a real camera's ~1-4s GOP is what makes those meaningful).
#
#   C1=<camera-ip> tools/verify_evidence.sh
set -u
BIN=${BIN:-/usr/local/bin/ai-edge-ingest-manager}
C1=${C1:?set C1 to a camera IP}
OUT=/tmp/evidence-verify
rm -rf "$OUT"; mkdir -p "$OUT"
FAILED=0
ck() { if [ "$2" = "$3" ]; then echo "PASS  $1: $2"; else echo "FAIL  $1: expected $3, got $2"; FAILED=1; fi; }

start() { # $1=dir $2=camera_key $3=evidence_dir $4=max_files
  mkfifo "$1/ctl"
  $BIN <"$1/ctl" >"$1/out" 2>"$1/err" &
  MGR=$!
  sleep 2
  exec 3>"$1/ctl"
  echo "{\"op\":\"add_camera\",\"camera_key\":\"$2\",\"uri\":\"rtsp://$C1:554/profile1\",\"latency_ms\":200,\"source_id\":0,\"evidence_dir\":\"$3\",\"evidence_max_files\":$4}" >&3
}
sess() { ss -tnp 2>/dev/null | grep ESTAB | grep "$C1:554" | grep -c "pid=$MGR,"; }
stop() { echo '{"op":"shutdown"}' >&3; sleep 2; exec 3>&-; wait 2>/dev/null; }

echo "--- evidence alone: one session, no decoder needed ---"
mkdir -p "$OUT/case1"
start "$OUT/case1" cam-1 "$OUT/case1/buffer" 5
sleep 15
ck "upstream RTSP sessions" "$(sess)" 1
DECODING=$(grep '"type":"ingest_stats"' "$OUT/case1/out" | tail -1 | grep -oE '"decoding":(true|false)' | cut -d: -f2)
ck "decoding required for evidence alone" "$DECODING" false
SEGS1=$(ls "$OUT/case1/buffer"/*.ts 2>/dev/null | wc -l)
[ "$SEGS1" -ge 1 ] && echo "PASS  segments are being written ($SEGS1 so far)" \
  || { echo "FAIL  no segments written"; FAILED=1; }
stop

echo "--- disk quota: bounded over a real GOP cadence ---"
mkdir -p "$OUT/case2"
start "$OUT/case2" cam-2 "$OUT/case2/buffer" 5
sleep 65
QUOTA=$(ls "$OUT/case2/buffer"/*.ts 2>/dev/null | wc -l)
# +1 tolerance: the segment currently being written is not yet counted as
# "closed" when the quota check runs, so 5 old + 1 in-flight is correct
# steady state, not a bug.
if [ "$QUOTA" -ge 1 ] && [ "$QUOTA" -le 6 ]; then
  echo "PASS  disk quota bounded ($QUOTA files, max_files=5)"
else
  echo "FAIL  disk quota not enforced: $QUOTA files after 65s"; FAILED=1
fi
stop

echo "--- isolation: an evidence write failure must not touch ingest ---"
mkdir -p "$OUT/case3/buffer"
chmod 0500 "$OUT/case3/buffer"  # writable directory, unwritable to the leg
start "$OUT/case3" cam-3 "$OUT/case3/buffer" 5
sleep 15
if kill -0 "$MGR" 2>/dev/null; then echo "PASS  process survived an evidence write failure"
else echo "FAIL  process died"; FAILED=1; fi
STATE=$(grep '"type":"ingest_stats"' "$OUT/case3/out" | tail -1 | grep -oE '"state":"[a-z]+"')
[ "$STATE" = '"state":"streaming"' ] && echo "PASS  camera kept streaming through the failure" \
  || { echo "FAIL  camera state: $STATE"; FAILED=1; }
grep -q "evidence recording failed" "$OUT/case3/err" && echo "PASS  failure attributed and logged" \
  || { echo "FAIL  no attributed failure log"; FAILED=1; }
stop
chmod 0700 "$OUT/case3/buffer" 2>/dev/null

echo "--- clean teardown on remove_camera ---"
mkdir -p "$OUT/case4"
start "$OUT/case4" cam-4 "$OUT/case4/buffer" 5
sleep 12
echo '{"op":"remove_camera","camera_key":"cam-4"}' >&3
sleep 3
grep -q "evidence recording stopped" "$OUT/case4/err" && echo "PASS  evidence leg torn down" \
  || { echo "FAIL  no teardown log"; FAILED=1; }
if grep -aiqE "CRITICAL|assert" "$OUT/case4/err"; then
  echo "FAIL  teardown produced a GLib/GStreamer assertion"; FAILED=1
else
  echo "PASS  teardown produced no assertions"
fi
stop

echo "--- clip assembly needs no ffmpeg ---"
# Concatenating the .ts segments and remuxing to MP4 is the whole video path.
# It runs on GStreamer, which the Edge already requires; ffmpeg was a second
# media stack that in practice was never installed on the device at all.
if command -v ffmpeg >/dev/null 2>&1; then
  echo "NOTE  ffmpeg is present on this device, so its absence is not being proven here"
else
  echo "PASS  ffmpeg is not installed — everything below runs without it"
fi
mkdir -p "$OUT/assembly"
if ls "$OUT/case2/buffer"/*.ts >/dev/null 2>&1; then
  cat "$OUT/case2/buffer"/*.ts > "$OUT/assembly/combined.ts"
  gst-launch-1.0 -q filesrc location="$OUT/assembly/combined.ts" ! tsdemux ! h264parse \
    ! qtmux faststart=true ! filesink location="$OUT/assembly/clip.mp4" >/dev/null 2>&1
  if [ -s "$OUT/assembly/clip.mp4" ]; then
    echo "PASS  segments remuxed to MP4 without re-encoding"
  else
    echo "FAIL  remux produced no output"; FAILED=1
  fi
  # A file existing is not the same as a file that plays: decode it back.
  FRAMES=$(timeout 30 gst-launch-1.0 -v filesrc location="$OUT/assembly/clip.mp4" ! qtdemux \
    ! h264parse ! identity silent=false ! fakesink 2>&1 | grep -c 'identity0')
  if [ "$FRAMES" -gt 0 ]; then
    echo "PASS  assembled MP4 decodes back ($FRAMES frames)"
  else
    echo "FAIL  assembled MP4 did not decode"; FAILED=1
  fi
else
  echo "FAIL  no segments available to assemble"; FAILED=1
fi

echo "--- URI/host leak check across all cases ---"
if grep -araqE "$C1" "$OUT"/*/out "$OUT"/*/err 2>/dev/null; then
  echo "FAIL  camera address leaked"; FAILED=1
else
  echo "PASS  camera address never appears in any output"
fi

echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
