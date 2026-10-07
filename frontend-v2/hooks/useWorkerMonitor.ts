"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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

const ONLINE_WINDOW_MS = 90_000;
const REFRESH_INTERVAL_MS = 10_000;
const CLOCK_TICK_MS = 1_000;

export function isWorkerConnected(worker: Worker, referenceNow: number): boolean {
  if (!worker.last_heartbeat) return false;
  const heartbeat = Date.parse(worker.last_heartbeat);
  const age = referenceNow - heartbeat;
  return Number.isFinite(heartbeat) && age >= 0 && age <= ONLINE_WINDOW_MS;
}

export function heartbeatText(value?: string): string {
  if (!value) return "Never";
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

/**
 * Ported from frontend's admin/workers page. Polls `/v1/workers` every 10s
 * and re-ticks a local clock every 1s so "Xs/m/h ago" text stays live
 * between polls without waiting for the next fetch.
 */
export function useWorkerMonitor() {
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [devices, setDevices] = useState<Record<string, WorkerDeviceInfo>>({});

  const load = useCallback(async (background = false) => {
    if (background) setRefreshing(true);
    try {
      // A unique URL prevents browser/proxy caches from preserving an old
      // heartbeat while this screen is polling the workers API.
      const [response, deviceResponse] = await Promise.all([
        aiFetch(`/workers?_=${Date.now()}`),
        // GPU readings are optional: the worker list must still load without them.
        aiFetch(`/system/device-info?_=${Date.now()}`).catch(() => null),
      ]);
      if (!response.ok) throw new Error(`Worker API returned ${response.status}`);
      const body = await response.json();
      setWorkers(Array.isArray(body?.data) ? body.data : []);
      if (deviceResponse?.ok) {
        const deviceBody = await deviceResponse.json().catch(() => null);
        setDevices(indexDeviceInfo(deviceBody?.data));
      }
      setError("");
      setNow(Date.now());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load workers.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(() => void load());
    const refreshId = window.setInterval(() => void load(true), REFRESH_INTERVAL_MS);
    const clockId = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => {
      window.clearInterval(refreshId);
      window.clearInterval(clockId);
    };
  }, [load]);

  const referenceNow = useMemo(() => {
    const heartbeats = workers
      .map((worker) => Date.parse(worker.last_heartbeat || ""))
      .filter(Number.isFinite);
    const latestHeartbeat = heartbeats.length > 0 ? Math.max(...heartbeats) : 0;
    // Browser clocks on factory PCs are not always synchronized. When the
    // local clock differs materially from a heartbeat that has just arrived,
    // anchor relative ages to that freshest heartbeat instead. Older workers
    // are still compared against it, so genuinely stale rows remain offline.
    return latestHeartbeat > 0 && Math.abs(now - latestHeartbeat) > 5 * 60_000 ? latestHeartbeat : now;
  }, [workers, now]);

  const counts = useMemo(() => {
    const connected = workers.filter((worker) => isWorkerConnected(worker, referenceNow));
    return {
      total: workers.length,
      connected: connected.length,
      busy: connected.filter((worker) => worker.status === "busy").length,
      offline: workers.length - connected.length,
    };
  }, [workers, referenceNow]);

  return { workers, devices, loading, refreshing, error, referenceNow, counts, refresh: () => void load(true) };
}
