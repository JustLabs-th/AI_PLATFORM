#!/bin/bash
# Two Workflows with DIFFERENT models sharing one real camera — the Phase 2
# exit criterion. Uses a PREBUILT engine, which is how production works: the
# Agent builds engines ahead of time and nvinfer only loads them.
#
# Build the engine used here once with:
#   trtexec --onnx=/opt/nvidia/deepstream/deepstream/samples/models/\
# Primary_Detector/resnet18_trafficcamnet_pruned.onnx \
#     --saveEngine=$HOME/engines/trafficcamnet_b1_fp16.engine --fp16 \
#     --shapes=input_1:0:1x3x544x960
#
# The engine's maxBatchSize must be >= the branch's camera count, so a branch
# watching N cameras needs an engine built with --shapes=input_1:0:Nx3x544x960.
# The Agent handles this automatically (it builds at len(manifest.Sources) and
# keys the engine cache by batch size); only hand-run tests have to match them
# up themselves.
#
# NOTE: infer_fps counts buffers leaving nvinfer, not parsed detections. These
# checks prove the pipeline flows, not that detections are correct.
#
#   C1=<camera-ip> [ENGINE=<path>] tools/verify_inference_branches.sh
set -u
BIN=${BIN:-/usr/local/bin/ai-edge-ingest-manager}
C1=${C1:?set C1 to the camera IP}
ENGINE=${ENGINE:-/home/edge/engines/trafficcamnet_b1_fp16.engine}
DS=/opt/nvidia/deepstream/deepstream
OUT=/tmp/infertest
rm -rf "$OUT"; mkdir -p "$OUT"

cleanup() { [ -n "${MGR:-}" ] && kill "$MGR" 2>/dev/null; exec 3>&- 2>/dev/null; wait 2>/dev/null; }
trap cleanup EXIT

# Two configs differing in threshold and tracker size so the Workflows are
# genuinely independent, not two references to one config.
mk_cfg() { # $1=path $2=threshold
  cat > "$1" <<EOF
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
pre-cluster-threshold=$2
EOF
}
mk_cfg "$OUT/model-a.txt" 0.2
mk_cfg "$OUT/model-b.txt" 0.6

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

send "{\"op\":\"add_branch\",\"deployment_id\":\"dep-a\",\"cameras\":[\"cam-1\"],\"inference\":{\"config_path\":\"$OUT/model-a.txt\"},\"mux\":{\"width\":960,\"height\":544}}"
send "{\"op\":\"add_branch\",\"deployment_id\":\"dep-b\",\"cameras\":[\"cam-1\"],\"inference\":{\"config_path\":\"$OUT/model-b.txt\"},\"mux\":{\"width\":960,\"height\":544},\"tracker\":{\"width\":480,\"height\":288}}"
sleep 40

ck "cam-1 upstream RTSP sessions (2 Workflows, 2 models)" "$(sess)" 1
ck "decoders for cam-1" "$(grep -c 'shared decode ready' "$OUT/mgr.err")" 1
ck "inference chains built" "$(grep -c 'inference chain ready' "$OUT/mgr.err")" 2
ck "branch failures" "$(grep -c '\"state\":\"failed\"' "$OUT/mgr.out")" 0

echo "--- per-branch inference throughput ---"
grep '"type":"branch_stats"' "$OUT/mgr.out" | tail -4
echo "--- camera ---"
grep '"type":"ingest_stats"' "$OUT/mgr.out" | tail -1

python3 - "$OUT/mgr.out" <<'PY'
import json, sys
lines = open(sys.argv[1]).read().splitlines()
stats = [json.loads(l) for l in lines if '"branch_stats"' in l]
last = {}
for s in stats: last[s['deployment_id']] = s
cam = [json.loads(l) for l in lines if '"ingest_stats"' in l]
decode_fps = cam[-1].get('decode_fps', 0) if cam else 0
ok = len(last) == 2
for dep, s in sorted(last.items()):
    good = s['infer_fps'] > 0 and abs(s['infer_fps'] - decode_fps) <= max(3.0, decode_fps * 0.15)
    ok &= good
    print(("PASS  " if good else "FAIL  ") + f"{dep}: infer_fps={s['infer_fps']} vs camera decode_fps={decode_fps}")
sys.exit(0 if ok else 1)
PY
[ $? -eq 0 ] || FAILED=1

echo "--- one Workflow fails, the other must survive ---"
send '{"op":"remove_branch","deployment_id":"dep-b"}'
sleep 8
ck "sessions after dep-b removed" "$(sess)" 1
ck "decode released prematurely" "$(grep -c 'shared decode released' "$OUT/mgr.err")" 0
LASTA=$(grep '"deployment_id":"dep-a"' "$OUT/mgr.out" | grep branch_stats | tail -1)
echo "$LASTA" | grep -q '"state":"running"' && echo "PASS  dep-a still running after dep-b left" \
  || { echo "FAIL  dep-a disturbed: $LASTA"; FAILED=1; }

echo "--- URI leak ---"
grep -aq "$C1" "$OUT/mgr.out" "$OUT/mgr.err" && { echo "FAIL  camera address leaked"; FAILED=1; } \
  || echo "PASS  camera address never appears in output"

send '{"op":"shutdown"}'
sleep 3
echo "RESULT: $([ $FAILED -eq 0 ] && echo ALL_PASS || echo FAILURES)"
exit $FAILED
