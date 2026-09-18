"use client";

import { useCallback, useEffect, useState } from "react";
import { createWorkflow, listWorkflows, type Workflow } from "@/lib/workflowApi";

export function useWorkflows(projectKey: string) {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setWorkflows(await listWorkflows(projectKey));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workflows.");
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    Promise.resolve().then(() => void refresh());
  }, [refresh]);

  const create = useCallback(
    async (input: { name: string; description: string }) => {
      const wf = await createWorkflow(projectKey, input);
      await refresh();
      return wf;
    },
    [projectKey, refresh]
  );

  return { workflows, loading, error, refresh, create };
}
