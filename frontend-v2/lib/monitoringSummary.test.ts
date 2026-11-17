import assert from "node:assert/strict";
import test from "node:test";
import type { Node } from "@xyflow/react";
import { summarizeDiagram, workerLiveStatus, workerResources } from "./monitoringSummary";

type N = Node<Record<string, unknown>>;
const n = (id: string, type: string, data: Record<string, unknown>): N => ({ id, type, position: { x: 0, y: 0 }, data });

test("summary counts per type in palette order, with status only for mapped nodes", () => {
  const rows = summarizeDiagram([
    n("w1", "asset", { assetType: "worker", liveStatus: "busy" }),
    n("e1", "asset", { assetType: "edge", liveStatus: "online" }),
    n("e2", "asset", { assetType: "edge", liveStatus: "offline" }),
    n("c1", "asset", { assetType: "camera", liveStatus: "stalled" }),
    n("s1", "asset", { assetType: "server" }),
    n("s2", "asset", { assetType: "server", liveStatus: "no metrics" }),
    n("z1", "zone", { label: "Zone" }),
    n("x1", "asset", { assetType: "custom", typeName: "PLC" }),
  ]);
  assert.deepEqual(
    rows.map((r) => [r.label, r.count, r.up, r.warn, r.down]),
    [
      ["Project Zone", 1, 0, 0, 0],
      ["Server", 2, 0, 0, 0],
      ["Edge", 2, 1, 0, 1],
      ["Camera", 1, 0, 1, 0],
      ["GPU Worker", 1, 1, 0, 0],
      ["Custom", 1, 0, 0, 0],
    ]
  );
  assert.deepEqual(summarizeDiagram([]), []);
});

const now = Date.parse("2026-10-08T05:00:00Z");
const worker = { id: "w", worker_key: "gpu-worker-01", worker_type: "training", status: "busy", created_at: "", last_heartbeat: "2026-10-08T04:59:40Z" };
const device = {
  worker_id: "w",
  gpus: [{ index: 0, name: "RTX 5090", utilization_pct: 87, memory_used_mb: 24100, memory_total_mb: 32607, temperature_c: 82 }],
};

test("worker node: reported status while heartbeating, offline after 90 s", () => {
  assert.equal(workerLiveStatus(worker, now), "busy");
  assert.equal(workerLiveStatus({ ...worker, last_heartbeat: "2026-10-08T04:55:00Z" }, now), "offline");
  assert.equal(workerLiveStatus(undefined, now), undefined);
});

test("worker node resources come from its first GPU, only while online", () => {
  const r = workerResources(worker, device, now);
  assert.equal(r?.gpuPercent, 87);
  assert.equal(r?.temperatureC, 82);
  assert.equal(r?.vramUsedBytes, 24100 * 1024 * 1024);
  assert.equal(workerResources({ ...worker, last_heartbeat: "2026-10-08T04:00:00Z" }, device, now), null);
  assert.equal(workerResources(worker, { worker_id: "w", gpus: [] }, now), null);
});
