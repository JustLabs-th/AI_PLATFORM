"use client";

import { useCallback, useEffect, useState } from "react";
import { createDataset, deleteDataset, listDatasets, type Dataset } from "@/lib/datasetsApi";

export function useDatasets(projectKey: string) {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setDatasets(await listDatasets(projectKey));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load datasets.");
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    // Deferred to a microtask — see hooks/useProjects.ts's comment on the
    // same pattern (react-hooks/set-state-in-effect).
    Promise.resolve().then(() => void refresh());
  }, [refresh]);

  const create = useCallback(
    async (input: { name: string; description: string }) => {
      const dataset = await createDataset(projectKey, input);
      setDatasets((prev) => [dataset, ...prev]);
      return dataset;
    },
    [projectKey]
  );

  const remove = useCallback(
    async (datasetId: string) => {
      await deleteDataset(projectKey, datasetId);
      setDatasets((prev) => prev.filter((d) => d.id !== datasetId));
    },
    [projectKey]
  );

  return { datasets, loading, error, refresh, create, remove };
}
