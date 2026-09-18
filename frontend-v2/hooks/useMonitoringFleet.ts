"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { listRegistryEdges, type RegistryEdge } from "@/lib/edgeRegistryApi";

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

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setFleet(await listRegistryEdges());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load project resources.");
    } finally {
      setLoading(false);
    }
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

  return { fleet, projects, allCameras, loading, error, refresh: load };
}
