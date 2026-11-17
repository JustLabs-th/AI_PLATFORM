import { aiFetch } from "@/lib/aiAuth";
import { indexDeviceInfo, type WorkerDeviceInfo } from "@/lib/workerGpu";

export interface Worker {
  id: string;
  worker_key: string;
  worker_type: string;
  status: "idle" | "busy" | "offline" | string;
  last_heartbeat?: string;
  created_at: string;
}

/** A worker heartbeats every 30 s; three missed beats means it is gone. */
export const WORKER_ONLINE_WINDOW_MS = 90_000;

export function isWorkerConnected(worker: Pick<Worker, "last_heartbeat">, referenceNow: number): boolean {
  if (!worker.last_heartbeat) return false;
  const heartbeat = Date.parse(worker.last_heartbeat);
  const age = referenceNow - heartbeat;
  return Number.isFinite(heartbeat) && age >= 0 && age <= WORKER_ONLINE_WINDOW_MS;
}

/** `GET /v1/workers`. The unique query defeats caches holding an old heartbeat. */
export async function listWorkers(): Promise<Worker[]> {
  const response = await aiFetch(`/workers?_=${Date.now()}`);
  if (!response.ok) throw new Error(`Worker API returned ${response.status}`);
  const body = await response.json();
  return Array.isArray(body?.data) ? body.data : [];
}

/** `GET /v1/system/device-info` — live GPU readings per worker, by worker id. */
export async function listWorkerDevices(): Promise<Record<string, WorkerDeviceInfo>> {
  const response = await aiFetch(`/system/device-info?_=${Date.now()}`);
  if (!response.ok) throw new Error(`Device info returned ${response.status}`);
  const body = await response.json().catch(() => null);
  return indexDeviceInfo(body?.data);
}
