"use client";

import { useCallback, useEffect, useState } from "react";
import { listModelVersions, importModel, type ImportModelInput, type ModelVersion } from "@/lib/modelsApi";

export function useModelVersions(projectKey: string) {
  const [versions, setVersions] = useState<ModelVersion[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setVersions(await listModelVersions(projectKey));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load model versions.");
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    // microtask-deferred — see hooks/useProjects.ts's note on the pattern.
    Promise.resolve().then(() => void refresh());
  }, [refresh]);

  const runImport = useCallback(
    async (input: ImportModelInput) => {
      await importModel(projectKey, input);
      await refresh();
    },
    [projectKey, refresh]
  );

  return { versions, loading, error, refresh, runImport };
}
