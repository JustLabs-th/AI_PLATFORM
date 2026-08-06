#!/bin/bash
# Phase 3: zone evaluation and event emission from the shared pipeline.
set -u
BIN=${BIN:-/usr/local/bin/ai-edge-ingest-manager}
C1=${C1:?set C1}
ENGINE=${ENGINE:-/home/edge/engines/trafficcamnet_b1_fp16.engine}
DS=/opt/nvidia/deepstream/deepstream
OUT=/tmp/zonetest
rm -rf "$OUT"; mkdir -p "$OUT"
cleanup() { [ -n "${MGR:-}" ] && kill "$MGR" 2>/dev/null; exec 3>&- 2>/dev/null; wait 2>/dev/null; }
trap cleanup EXIT

# trafficcamnet's own parser (no custom-lib-path), so detections actually parse.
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

mkfifo "$OUT/ctl"
$BIN <"$OUT/ctl" >"$OUT/out" 2>"$OUT/err" &
MGR=$!
exec 3>"$OUT/ctl"
sleep 2
send() { echo "$1" >&3; }
FAILED=0
ck() { if [ "$2" = "$3" ]; then echo "PASS  $1: $2"; else echo "FAIL  $1: expected $3, got $2"; FAILED=1; fi; }

send "{\"op\":\"add_camera\",\"camera_key\":\"cam-1\",\"uri\":\"rtsp://$C1:554/profile1\",\"latency_ms\":200,\"source_id\":0}"
sleep 12

# zone "whole" covers the entire frame. Anything detected is already inside it,
# and v1's rule is that appearing inside is occupancy, not an entry — so this
# zone must never fire, however many objects the camera sees.
# zone "right" covers the right half; crossing into it is a genuine entry.
send '{"op":"add_branch","deployment_id":"dep-zone","cameras":["cam-1"],"inference":{"config_path":"'"$OUT/infer.txt"'"},"tracker":{"enabled":true},"mux":{"width":960,"height":544},"zone_config":{"min_track_frames":3,"stale_track_frames":90,"class_name":"car"},"sources":[{"source_id":0,"camera_key":"cam-1","zones":[{"id":"whole","name":"Whole frame","polygon":[[0.0,0.0],[1.0,0.0],[1.0,1.0],[0.0,1.0]]},{"id":"right","name":"Right half","polygon":[[0.5,0.0],[1.0,0.0],[1.0,1.0],[0.5,1.0]]},{"id":"bad","name":"Degenerate","polygon":[[0.1,0.1],[0.2,0.2]]}]}]}'
sleep 60

echo "--- branch stats ---"
grep branch_stats "$OUT/out" | tail -2
echo "--- events emitted ---"
grep '"type":"event"' "$OUT/out" | tail -3
echo "--- event count by zone ---"
for z in whole right; do
  printf '  zone %-6s %s event(s)\n' "$z" "$(grep -c "\"zone_id\":\"$z\"" "$OUT/out")"
done

# Degenerate polygons must be dropped at parse time, not silently treated as
# a zone that can never contain anything.
grep -q "ignoring degenerate zone 'bad'" "$OUT/err" \
  && echo "PASS  degenerate zone rejected at parse time" \
  || { echo "FAIL  degenerate zone was not rejected"; FAILED=1; }

LAST=$(grep branch_stats "$OUT/out" | tail -1)
ZONES=$(echo "$LAST" | grep -oE '"zones":[0-9]+' | cut -d: -f2)
TRACKED=$(echo "$LAST" | grep -oE '"tracked":[0-9]+' | cut -d: -f2)
ck "zones loaded (degenerate one dropped)" "$ZONES" 2
if [ "${TRACKED:-0}" -gt 0 ]; then
  echo "PASS  detections reached the zone stage (tracked=$TRACKED)"
else
  echo "WARN  nothing tracked — either no objects in view, or detections are not reaching zones"
fi
WHOLE=$(grep -c '"zone_id":"whole"' "$OUT/out")
ck "full-frame zone fired nothing (occupancy is not entry)" "$WHOLE" 0

echo "--- errors ---"
grep -iE "error|assert" "$OUT/err" | grep -viE "NvMMLite|Opening in" | head -4
send '{"op":"shutdown"}'
sleep 2
echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
