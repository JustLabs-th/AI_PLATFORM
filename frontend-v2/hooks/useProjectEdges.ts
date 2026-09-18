"use client";

import { useCallback, useEffect, useState } from "react";
import {
  getEdgeWithCameras,
  listProjectEdges,
  type EdgeWithCameras,
} from "@/lib/projectEdgesApi";

const REFRESH_MS = 12_000;

/**
 * The project's assigned Edge devices, each enriched with its camera list
 * (a per-edge detail call). Polls every 12s so heartbeat/resource chips
 * stay live while the section is open.
 */
export function useProjectEdges(projectKey: string) {
  const [edges, setEdges] = useState<EdgeWithCameras[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const rows = await listProjectEdges(projectKey);
      const detailed = await Promise.all(
        rows.map(async (edge): Promise<EdgeWithCameras> => {
          try {
            const detail = await getEdgeWithCameras(projectKey, edge.edge_key);
            const cameras = Array.from(
              new Map((detail.cameras ?? []).map((c) => [c.camera_key, c])).values()
            );
            return { ...edge, ...detail, cameras };
          } catch {
            return edge; // keep the fleet usable if one detail call fails
          }
        })
      );
      setEdges(detailed);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load edge devices.");
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    // microtask-deferred initial load — see hooks/useProjects.ts's note.
    Promise.resolve().then(() => void refresh());
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  return { edges, loading, error, refresh };
}
