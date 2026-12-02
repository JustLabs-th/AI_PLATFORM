"use client";

import { useCallback, useEffect, useState } from "react";
import { createWorkflow, deleteWorkflow, duplicateWorkflow, listWorkflows, type Workflow } from "@/lib/workflowApi";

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

  const duplicate = useCallback(
    async (sourceKey: string, input: { name: string; description: string }) => {
      const wf = await duplicateWorkflow(projectKey, sourceKey, input);
      await refresh();
      return wf;
    },
    [projectKey, refresh]
  );

  const remove = useCallback(
    async (workflowKey: string) => {
      const outcome = await deleteWorkflow(projectKey, workflowKey);
      await refresh();
      return outcome;
    },
    [projectKey, refresh]
  );

  return { workflows, loading, error, refresh, create, duplicate, remove };
}
