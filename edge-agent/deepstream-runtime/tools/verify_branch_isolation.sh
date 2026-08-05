#!/bin/bash
# A broken Workflow must fail alone: ingest keeps running, sibling Workflows
# keep inferring, and the process does not exit.
set -u
BIN=${BIN:-/usr/local/bin/ai-edge-ingest-manager}
C1=${C1:?set C1 to the camera IP}
ENGINE=${ENGINE:-/home/edge/engines/trafficcamnet_b1_fp16.engine}
DS=/opt/nvidia/deepstream/deepstream
OUT=/tmp/failiso
rm -rf "$OUT"; mkdir -p "$OUT"
cleanup() { [ -n "${MGR:-}" ] && kill "$MGR" 2>/dev/null; exec 3>&- 2>/dev/null; wait 2>/dev/null; }
trap cleanup EXIT

cat > "$OUT/good.txt" <<EOF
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
gie-unique-id=1
cluster-mode=2
[class-attrs-all]
pre-cluster-threshold=0.3
EOF
# Corrupt engine: right filename, garbage contents — deserialization fails at
# state change, which is how a stale or truncated engine behaves in the field.
head -c 4096 /dev/urandom > "$OUT/broken.engine"
sed "s#model-engine-file=.*#model-engine-file=$OUT/broken.engine#" "$OUT/good.txt" > "$OUT/bad.txt"

mkfifo "$OUT/ctl"
$BIN <"$OUT/ctl" >"$OUT/mgr.out" 2>"$OUT/mgr.err" &
MGR=$!
exec 3>"$OUT/ctl"
sleep 2
send() { echo "$1" >&3; }
sess() { ss -tnp 2>/dev/null | grep ESTAB | grep "$C1:554" | grep -c "pid=$MGR," ; }
FAILED=0
ck() { if [ "$2" = "$3" ]; then echo "PASS  $1: $2"; else echo "FAIL  $1: expected $3, got $2"; FAILED=1; fi; }

send "{\"op\":\"add_camera\",\"camera_key\":\"cam-1\",\"uri\":\"rtsp://$C1:554/profile1\",\"latency_ms\":200,\"source_id\":0}"
sleep 10
send "{\"op\":\"add_branch\",\"deployment_id\":\"good\",\"cameras\":[\"cam-1\"],\"inference\":{\"config_path\":\"$OUT/good.txt\"},\"mux\":{\"width\":960,\"height\":544}}"
sleep 20
send "{\"op\":\"add_branch\",\"deployment_id\":\"bad\",\"cameras\":[\"cam-1\"],\"inference\":{\"config_path\":\"$OUT/bad.txt\"},\"mux\":{\"width\":960,\"height\":544}}"
sleep 30

if kill -0 "$MGR" 2>/dev/null; then echo "PASS  process survived the broken Workflow"
else echo "FAIL  process died"; FAILED=1; fi
ck "camera still on 1 RTSP session" "$(sess)" 1

LASTCAM=$(grep '"type":"ingest_stats"' "$OUT/mgr.out" | tail -1)
echo "$LASTCAM" | grep -q '"state":"streaming"' && echo "PASS  ingest unaffected" \
  || { echo "FAIL  ingest disturbed: $LASTCAM"; FAILED=1; }

GOOD=$(grep '"deployment_id":"good"' "$OUT/mgr.out" | grep branch_stats | tail -1)
if echo "$GOOD" | grep -q '"state":"running"' && \
   [ "$(echo "$GOOD" | grep -oE '"infer_fps":[0-9.]+' | cut -d: -f2 | cut -d. -f1)" -gt 0 ] 2>/dev/null; then
  echo "PASS  healthy Workflow kept inferring: $(echo "$GOOD" | grep -oE '"infer_fps":[0-9.]+')"
else
  echo "FAIL  healthy Workflow was disturbed: $GOOD"; FAILED=1
fi

if grep -q '"deployment_id":"bad","state":"failed"' "$OUT/mgr.out"; then
  echo "PASS  broken Workflow reported itself failed"
else
  echo "FAIL  broken Workflow did not report failure"; FAILED=1
fi

echo "--- how the failure was reported ---"
grep -E 'branch (bad|good)' "$OUT/mgr.err" | tail -4
send '{"op":"shutdown"}'
sleep 3
echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
