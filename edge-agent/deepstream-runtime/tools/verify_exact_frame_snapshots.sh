#!/bin/bash
# Phase 4: the snapshot is the frame the detection was made on.
#
# This is the claim the exit criterion turns on ("snapshot, crop, and video
# match the event camera and timestamp"), and it is the one thing a seek-based
# approach cannot deliver: seeking into assembled video lands on the nearest
# keyframe, at whatever resolution the clip happens to be. Here the native
# process captures off the decoded NVMM tee at the instant the zone fires and
# matches it to the detection by presentation timestamp.
#
# Uses the looping traffic clip rather than a live camera because zone entries
# have to be reproducible — a live scene may simply have nothing cross the
# boundary while the test is watching, and "no event" is then correct rather
# than informative.
#
# Setup is the same as verify_zone_events.sh (clips + a batch-1 engine).
set -u
BUILD=${BUILD:-$(cd "$(dirname "$0")/../build" && pwd)}
BIN=${BIN:-/usr/local/bin/ai-edge-ingest-manager}
CLIPS=${CLIPS:-$HOME/clips}
ENGINE=${ENGINE:-$HOME/engines/trafficcamnet_b1_fp16.engine}
DS=/opt/nvidia/deepstream/deepstream
OUT=/tmp/exact-frame-verify
rm -rf "$OUT"; mkdir -p "$OUT"
FAILED=0

cat > "$OUT/infer.txt" <<EOF
[property]
gpu-id=0
net-scale-factor=0.00392156862745098
model-engine-file=$ENGINE
labelfile-path=$DS/samples/models/Primary_Detector/labels.txt
batch-size=1
process-mode=1
model-color-format=0
network-mode=2
num-detected-classes=4
interval=0
gie-unique-id=1
cluster-mode=2
[class-attrs-all]
topk=20
nms-iou-threshold=0.5
pre-cluster-threshold=0.2
EOF

jpeg_dims() { # prints "W H" for a JPEG, by walking to the SOF marker
  python3 - "$1" <<'PY'
import struct, sys
data = open(sys.argv[1], 'rb').read()
i = 2
while i < len(data):
    if data[i] != 0xFF:
        break
    marker = data[i + 1]
    if marker in (0xD8, 0xD9):
        i += 2
        continue
    if 0xC0 <= marker <= 0xC3:
        height = struct.unpack('>H', data[i + 5:i + 7])[0]
        width = struct.unpack('>H', data[i + 7:i + 9])[0]
        print(width, height)
        break
    i += 2 + struct.unpack('>H', data[i + 2:i + 4])[0]
PY
}

# $1=mux width $2=mux height $3=port $4=label
run_case() {
  local width=$1 height=$2 port=$3 label=$4
  local dir="$OUT/$port"
  mkdir -p "$dir"
  "$BUILD/ai-rtsp-test-server" --port "$port" --mounts 1 --file "$CLIPS/traffic.h264" >"$dir/srv.log" 2>&1 &
  local srv=$!
  sleep 4
  mkfifo "$dir/ctl"
  $BIN <"$dir/ctl" >"$dir/out" 2>"$dir/err" &
  local mgr=$!
  sleep 2
  exec 3>"$dir/ctl"
  echo "{\"op\":\"add_camera\",\"camera_key\":\"cam-x\",\"uri\":\"rtsp://127.0.0.1:$port/cam1\",\"latency_ms\":200,\"source_id\":0,\"evidence_dir\":\"$dir/buffer\",\"evidence_max_files\":20}" >&3
  sleep 8
  echo "{\"op\":\"add_branch\",\"deployment_id\":\"dep-x\",\"cameras\":[\"cam-x\"],\"inference\":{\"config_path\":\"$OUT/infer.txt\"},\"tracker\":{\"enabled\":true},\"mux\":{\"width\":$width,\"height\":$height},\"zone_config\":{\"min_track_frames\":3,\"stale_track_frames\":90,\"class_name\":\"car\"},\"sources\":[{\"source_id\":0,\"camera_key\":\"cam-x\",\"zones\":[{\"id\":\"near\",\"name\":\"Near\",\"polygon\":[[0.35,0.80],[1.0,0.80],[1.0,1.0],[0.35,1.0]]}]}]}" >&3
  sleep 60

  local events fallbacks
  events=$(grep -c 'snapshot_path' "$dir/out")
  if [ "$events" -gt 0 ]; then
    echo "PASS  $label: $events event(s) carried an exact frame"
  else
    echo "FAIL  $label: no event carried a snapshot path"; FAILED=1
  fi

  # The whole point: matched by PTS, not by proximity. Any fallback means the
  # snapshot is a neighbouring frame rather than THE frame.
  fallbacks=$(grep -c 'neighbouring frame' "$dir/err")
  if [ "$fallbacks" = "0" ]; then
    echo "PASS  $label: every snapshot matched the detection frame exactly"
  else
    echo "FAIL  $label: $fallbacks snapshot(s) fell back to a neighbouring frame"; FAILED=1
  fi

  # Full source resolution regardless of the mux the branch scales to — that is
  # what taking the frame off the NVMM tee, ahead of the mux, buys.
  local snap dims
  snap=$(ls "$dir/buffer/frames"/*.jpg 2>/dev/null | head -1)
  if [ -n "$snap" ]; then
    dims=$(jpeg_dims "$snap")
    if [ "$dims" = "1920 1080" ]; then
      echo "PASS  $label: snapshot is source resolution ($dims), not mux (${width}x${height})"
    else
      echo "FAIL  $label: snapshot is ${dims}, expected the source's 1920 1080"; FAILED=1
    fi
  else
    echo "FAIL  $label: no snapshot file written"; FAILED=1
  fi

  # The path is transport between the two processes; publishing it inside the
  # payload would leak a local filesystem path to ai-service and user Python.
  if grep '"type":"event"' "$dir/out" | head -1 | grep -q '"payload":{[^}]*snapshot'; then
    echo "FAIL  $label: snapshot path leaked into the published payload"; FAILED=1
  else
    echo "PASS  $label: snapshot path stays out of the published payload"
  fi

  echo "      $(grep '"type":"ingest_stats"' "$dir/out" | tail -1 | grep -oE '"(snapshots|snapshots_written|evidence_segments)":[a-z0-9]+' | tr '\n' ' ')"
  echo '{"op":"shutdown"}' >&3
  sleep 2
  exec 3>&-
  kill "$srv" "$mgr" 2>/dev/null
  wait 2>/dev/null
  sleep 1
}

# Two mux sizes: the snapshot must be the source frame in both, which is what
# separates "off the NVMM tee" from "whatever the branch happened to scale to".
run_case 1920 1080 8660 "mux 1920x1080"
run_case 960 544 8661 "mux 960x544"

echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
