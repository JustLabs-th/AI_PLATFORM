#!/bin/bash
# Phase 3: a zone entry actually fires an event, and the codec does not matter.
#
# A live camera cannot prove this on demand — nothing may cross the boundary
# while you watch, and "no event" is then correct rather than informative. This
# replays a recorded traffic clip through ai-rtsp-test-server so vehicles cross
# a fixed zone every loop, which makes entries reproducible.
#
# It also runs the same clip as H.265, the one codec no generated test source
# reaches, exercising rtph265depay/h265parse/the H.265 capsfilter and the
# decoder's H.265 path end to end.
#
# Setup, once per device:
#   S=/opt/nvidia/deepstream/deepstream/samples/streams
#   mkdir -p ~/clips
#   gst-launch-1.0 -q filesrc location=$S/sample_1080p_h264.mp4 ! qtdemux ! \
#     h264parse ! video/x-h264,stream-format=byte-stream,alignment=au ! \
#     filesink location=~/clips/traffic.h264
#   gst-launch-1.0 -q filesrc location=$S/sample_1080p_h265.mp4 ! qtdemux ! \
#     h265parse ! video/x-h265,stream-format=byte-stream,alignment=au ! \
#     filesink location=~/clips/traffic.h265
#   # plus a batch-1 engine, see verify_inference_branches.sh
set -u
BUILD=${BUILD:-$(cd "$(dirname "$0")/../build" && pwd)}
BIN=${BIN:-/usr/local/bin/ai-edge-ingest-manager}
CLIPS=${CLIPS:-$HOME/clips}
ENGINE=${ENGINE:-$HOME/engines/trafficcamnet_b1_fp16.engine}
DS=/opt/nvidia/deepstream/deepstream
OUT=/tmp/zone-events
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

# $1=clip $2=mux width $3=mux height $4=port $5=label
run_case() {
  local clip=$1 width=$2 height=$3 port=$4 label=$5
  local dir="$OUT/$port"
  mkdir -p "$dir"
  "$BUILD/ai-rtsp-test-server" --port "$port" --mounts 1 --file "$clip" >"$dir/srv.log" 2>&1 &
  local srv=$!
  sleep 4
  mkfifo "$dir/ctl"
  $BIN <"$dir/ctl" >"$dir/out" 2>"$dir/err" &
  local mgr=$!
  sleep 2
  exec 3>"$dir/ctl"
  echo "{\"op\":\"add_camera\",\"camera_key\":\"cam-t\",\"uri\":\"rtsp://127.0.0.1:$port/cam1\",\"latency_ms\":200,\"source_id\":0}" >&3
  sleep 8
  # Zone over the near lane. Vehicles are detected far away first, so they are
  # confirmed outside before they arrive — an entry, not occupancy.
  echo "{\"op\":\"add_branch\",\"deployment_id\":\"dep-z\",\"cameras\":[\"cam-t\"],\"inference\":{\"config_path\":\"$OUT/infer.txt\"},\"tracker\":{\"enabled\":true},\"mux\":{\"width\":$width,\"height\":$height},\"zone_config\":{\"min_track_frames\":3,\"stale_track_frames\":90,\"class_name\":\"car\"},\"sources\":[{\"source_id\":0,\"camera_key\":\"cam-t\",\"zones\":[{\"id\":\"near\",\"name\":\"Near\",\"polygon\":[[0.35,0.80],[1.0,0.80],[1.0,1.0],[0.35,1.0]]}]}]}" >&3
  sleep 80

  local events codec
  events=$(grep -c '"type":"event"' "$dir/out")
  codec=$(grep '"type":"ingest_stats"' "$dir/out" | tail -1 | grep -oE '"codec":"[a-z0-9]+"' | cut -d'"' -f4)
  if [ "$events" -gt 0 ]; then
    echo "PASS  $label: $events entry event(s), codec=$codec"
  else
    echo "FAIL  $label: no entry events (codec=$codec)"; FAILED=1
  fi
  # Every event must be attributable and shaped like the v1 contract.
  if [ "$events" -gt 0 ]; then
    local bad
    bad=$(grep '"type":"event"' "$dir/out" | grep -cv '"deployment_id":"dep-z"' || true)
    [ "$bad" = "0" ] && echo "PASS  $label: all events carry their deployment id" \
      || { echo "FAIL  $label: $bad event(s) mis-attributed"; FAILED=1; }
    grep -q '"transition":"entered"' "$dir/out" && grep -q '"zone_id":"near"' "$dir/out" \
      && grep -q '"track_id"' "$dir/out" && grep -q '"bbox"' "$dir/out" \
      && echo "PASS  $label: payload keeps the v1 shape" \
      || { echo "FAIL  $label: payload shape changed"; FAILED=1; }
  fi
  echo "      $(grep '"type":"branch_stats"' "$dir/out" | tail -1 | grep -oE '"(tracked|armed|inside|events_total)":[0-9]+' | tr '\n' ' ')"
  echo '{"op":"shutdown"}' >&3
  sleep 2
  exec 3>&-
  kill "$srv" "$mgr" 2>/dev/null
  wait 2>/dev/null
  sleep 1
}

# Two mux sizes: object coordinates are in mux space, so normalising against
# the source resolution instead silently confines every anchor to the top-left
# corner of the unit square and no zone below or right of it can ever fire.
# Both must produce events, and they must agree.
run_case "$CLIPS/traffic.h264" 960 544 8630 "H.264 mux 960x544"
run_case "$CLIPS/traffic.h264" 1920 1080 8631 "H.264 mux 1920x1080"
run_case "$CLIPS/traffic.h265" 1920 1080 8632 "H.265 mux 1920x1080"

echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
