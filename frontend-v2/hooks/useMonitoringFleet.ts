"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { listRegistryEdges, type RegistryEdge } from "@/lib/edgeRegistryApi";
import { listHosts, type HostMetrics } from "@/lib/hostsApi";
import type { WorkerDeviceInfo } from "@/lib/workerGpu";
import { listWorkerDevices, listWorkers, type Worker } from "@/lib/workersApi";

/**
 * Cross-project fleet data for the monitoring "Big Picture" diagram — reuses
 * the same `/admin/edges` registry call the Edge Registry admin page uses
 * (it already returns `project_id`/`project_name` and each Edge's cameras),
 * rather than standing up a second fleet-specific API module.
 */
export function useMonitoringFleet() {
  const [fleet, setFleet] = useState<RegistryEdge[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [hosts, setHosts] = useState<HostMetrics[]>([]);
  const [hostsConfigured, setHostsConfigured] = useState(false);
  const [hostsError, setHostsError] = useState("");
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [workerDevices, setWorkerDevices] = useState<Record<string, WorkerDeviceInfo>>({});
  const [loadedAt, setLoadedAt] = useState(() => Date.now());

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    // Host metrics are optional: a failure there must not hide the Edge fleet.
    const [edgesResult, hostsResult, workersResult, devicesResult] = await Promise.allSettled([
      listRegistryEdges(),
      listHosts(),
      listWorkers(),
      listWorkerDevices(),
    ]);
    // Workers and their GPU readings are optional extras on this page.
    if (workersResult.status === "fulfilled") setWorkers(workersResult.value);
    if (devicesResult.status === "fulfilled") setWorkerDevices(devicesResult.value);
    setLoadedAt(Date.now());
    if (edgesResult.status === "fulfilled") setFleet(edgesResult.value);
    else setError(edgesResult.reason instanceof Error ? edgesResult.reason.message : "Unable to load project resources.");
    if (hostsResult.status === "fulfilled") {
      setHosts(hostsResult.value.hosts);
      setHostsConfigured(hostsResult.value.configured);
      setHostsError("");
    } else {
      setHostsError(hostsResult.reason instanceof Error ? hostsResult.reason.message : "Unable to load host metrics.");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    Promise.resolve().then(() => void load());
  }, [load]);

  const projects = useMemo(() => {
    const map = new Map<string, string>();
    fleet.forEach((edge) => {
      if (edge.project_id && edge.project_name) map.set(edge.project_id, edge.project_name);
    });
    return Array.from(map.entries());
  }, [fleet]);

  const allCameras = useMemo(
    () => fleet.flatMap((edge) => (edge.cameras || []).map((camera) => ({ camera, edge }))),
    [fleet]
  );

  return { fleet, projects, allCameras, hosts, hostsConfigured, hostsError, workers, workerDevices, loadedAt, loading, error, refresh: load };
}
