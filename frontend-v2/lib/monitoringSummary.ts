/**
 * Diagram summary and GPU-worker node mapping - pure, so it can be unit tested.
 */
import type { Node } from "@xyflow/react";
import type { EdgeResources } from "./edgeResources";
import { assetCatalog, statusTone } from "./monitoringDiagram";
import type { WorkerDeviceInfo } from "./workerGpu";
import { isWorkerConnected, type Worker } from "./workersApi";

type DiagramNode = Node<Record<string, unknown>>;

export interface SummaryRow {
  key: string;
  label: string;
  count: number;
  /** Counted only for nodes mapped to a live resource (they carry a status). */
  up: number;
  warn: number;
  down: number;
}

const ORDER = ["zone", ...assetCatalog.map((a) => a.type)];

/** Count nodes per type, and per status for the ones that show a live status. */
export function summarizeDiagram(nodes: readonly DiagramNode[]): SummaryRow[] {
  const rows = new Map<string, SummaryRow>();
  for (const n of nodes) {
    const key = n.type === "zone" ? "zone" : String(n.data.assetType || "server");
    const label = key === "zone" ? "Project Zone" : assetCatalog.find((a) => a.type === key)?.label ?? key;
    const row = rows.get(key) ?? { key, label, count: 0, up: 0, warn: 0, down: 0 };
    row.count += 1;
    if (n.data.liveStatus !== undefined) {
      const tone = statusTone(n.data.liveStatus);
      if (tone !== "unknown") row[tone] += 1;
    }
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
}

/** Live status of a GPU worker node: its reported idle/busy while heartbeating, else offline. */
export function workerLiveStatus(worker: Worker | undefined, referenceNow: number): string | undefined {
  if (!worker) return undefined;
  return isWorkerConnected(worker, referenceNow) ? worker.status : "offline";
}

/** GPU readings of an online worker, in the shared node-stats shape (first GPU). */
export function workerResources(
  worker: Worker | undefined,
  device: WorkerDeviceInfo | undefined,
  referenceNow: number
): EdgeResources | null {
  if (!worker || !isWorkerConnected(worker, referenceNow)) return null;
  const gpu = device?.gpus?.[0];
  if (!gpu) return null;
  const mb = 1024 * 1024;
  return {
    gpuPercent: gpu.utilization_pct,
    vramUsedBytes: gpu.memory_used_mb !== undefined ? gpu.memory_used_mb * mb : undefined,
    vramTotalBytes: gpu.memory_total_mb ? gpu.memory_total_mb * mb : undefined,
    temperatureC: gpu.temperature_c,
  };
}
