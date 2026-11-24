#!/usr/bin/env bash
# Read-only load probe for a Jetson Edge: how busy are the GPU, the hardware engines and the ingest process?
# Needs no sudo. Run it from a workstation that can SSH to the Edge:
#
#   ssh edge@<ip> 'bash -s' < deploy/probe-edge-load.sh            # 60 s trace (default)
#   ssh edge@<ip> 'SECONDS_TO_TRACE=60 bash -s' < deploy/probe-edge-load.sh
#
# Why jtop and not tegrastats: the GPU load is bursty (batches of frames). tegrastats prints a point sample
# per interval and can alias with the burst rhythm (it read ~45 % where jtop read ~86 % on the same machine
# on 2026-11-24). Even jtop swings a lot: three traces within ~10 minutes on one idle-looking Edge read 29 %,
# 86 % and 92 % GPU. So use a trace of 60 s or more, repeat it, and compare only runs made under the SAME conditions
# (same cameras, same number of live viewers, similar scene). The GPU clock is reported too: if it is below its
# maximum, a load percentage is not comparable between runs.
#
# Do not rely on the heartbeat's `infer_fps` / `duty_cycle_percent` to see the effect of Model-node
# `every_n_frames`: both count every buffer that passes nvinfer, skipped batches included, and the duty cycle of a
# primary model is fixed at 100. GPU load and the ingest CPU below are the honest signals.
set +e
SECS="${SECONDS_TO_TRACE:-60}"
INGEST="$(pgrep -f /usr/local/bin/ai-edge-ingest-manager | head -1)"
[ -n "$INGEST" ] || { echo "ingest manager is not running"; exit 1; }

echo "device time $(date +%T)   ingest pid $INGEST, up $(ps -o etimes= -p "$INGEST" | tr -d ' ') s"
echo "agent: $(systemctl is-active edge-agent), restarts $(systemctl show -p NRestarts --value edge-agent)"
echo "web/live clients on :9090: $(ss -tn state established '( sport = :9090 )' 2>/dev/null | tail -n +2 | wc -l)"
echo "decoders: $(ps -T -p "$INGEST" -o comm= | grep -c V4L2_DecThread)   encoders (preview/NVENC): $(ps -T -p "$INGEST" -o comm= | grep -c V4L2_EncThread)"

SECS="$SECS" INGEST="$INGEST" python3 - <<'PY'
import os, time
from jtop import jtop

secs = int(os.environ["SECS"]); pid = int(os.environ["INGEST"]); hz = os.sysconf("SC_CLK_TCK")
def ticks():
    f = open(f"/proc/{pid}/stat").read().split(")")[-1].split()
    return int(f[11]) + int(f[12])

gpu, cpu, tj, freq = [], [], [], []
with jtop() as j:
    last, t0 = ticks(), time.time()
    for _ in range(secs):
        time.sleep(1)
        s = j.stats
        now, t1 = ticks(), time.time()
        cpu.append((now - last) / hz / (t1 - t0) * 100); last, t0 = now, t1
        gpu.append(float(s.get("GPU") or 0)); tj.append(float(s.get("Temp tj") or 0))
        f = list(j.gpu.values())[0].get("freq", {}); freq.append((f.get("cur") or 0, f.get("max") or 0))
        nvenc = s.get("NVENC")
    avg = lambda a: sum(a) / len(a) if a else 0.0
    cur = avg([c for c, _ in freq]) / 1000; top = max([m for _, m in freq] or [0]) / 1000
    thirds = [gpu[i * len(gpu) // 3:(i + 1) * len(gpu) // 3] for i in range(3)]
    print(f"trace {secs} s:  GPU mean {avg(gpu):.0f}% (min {min(gpu):.0f}, max {max(gpu):.0f})   "
          f"thirds {avg(thirds[0]):.0f}/{avg(thirds[1]):.0f}/{avg(thirds[2]):.0f}%   GPU clock {cur:.0f} of {top:.0f} MHz")
    print(f"           ingest CPU mean {avg(cpu):.0f}% of one core   tj {avg(tj):.1f} C (max {max(tj):.1f})   NVENC {nvenc}")
PY
