import assert from "node:assert/strict";
import test from "node:test";
import { formatPower, formatVram, gpuTempTone, indexDeviceInfo, vramPercent } from "./workerGpu";

// Shape of ai-service /v1/system/device-info with worker-01's real RTX 5090 reading.
const raw = [
  {
    device: "cuda",
    cuda_available: true,
    gpu_name: "NVIDIA GeForce RTX 5090",
    gpu_count: 1,
    worker_id: "w-1",
    updated_at: "2026-10-07T05:00:00Z",
    gpus: [
      {
        index: 0,
        name: "NVIDIA GeForce RTX 5090",
        utilization_pct: 0,
        memory_used_mb: 1026,
        memory_total_mb: 32607,
        temperature_c: 34,
        power_w: 4.45,
        power_limit_w: 575,
        fan_pct: 0,
      },
    ],
  },
];

test("indexes device info by worker and keeps zero readings", () => {
  const byWorker = indexDeviceInfo(raw);
  const g = byWorker["w-1"].gpus?.[0];
  assert.equal(g?.utilization_pct, 0);
  assert.equal(g?.temperature_c, 34);
  assert.equal(formatVram(g!), "1.0/31.8 GB");
  assert.equal(formatPower(g!), "4/575 W");
  assert.ok(Math.abs((vramPercent(g!) ?? 0) - 3.146) < 0.01);
});

test("drops malformed entries and missing sensors", () => {
  const byWorker = indexDeviceInfo([
    null,
    { worker_id: "" },
    { worker_id: "w-2", gpus: [{ name: "no index" }, { index: 1, temperature_c: "hot", power_w: 50 }] },
    "junk",
  ]);
  assert.deepEqual(Object.keys(byWorker), ["w-2"]);
  const g = byWorker["w-2"].gpus?.[0];
  assert.equal(byWorker["w-2"].gpus?.length, 1);
  assert.equal(g?.name, "GPU 1");
  assert.equal(g?.temperature_c, undefined);
  assert.equal(formatVram(g!), "—");
  assert.equal(formatPower(g!), "50 W");
  assert.deepEqual(indexDeviceInfo({ not: "a list" }), {});
});

test("temperature tones", () => {
  assert.equal(gpuTempTone(34), "success");
  assert.equal(gpuTempTone(82), "warning");
  assert.equal(gpuTempTone(90), "error");
});
