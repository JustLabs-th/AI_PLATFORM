"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { listProjectEdges, type ProjectEdge } from "@/lib/projectEdgesApi";
import { freeEdges } from "@/lib/workflowEdges";
import {
  createWorkflow,
  deleteWorkflow,
  duplicateWorkflow,
  listWorkflows,
  setWorkflowEdge,
  type Workflow,
} from "@/lib/workflowApi";

/** The project's workflows and Edges. One Edge, one workflow: `freeEdgeList` are the Edges still open. */
export function useWorkflows(projectKey: string) {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [edges, setEdges] = useState<ProjectEdge[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, edgeList] = await Promise.all([listWorkflows(projectKey), listProjectEdges(projectKey)]);
      setWorkflows(list);
      setEdges(edgeList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workflows.");
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    Promise.resolve().then(() => void refresh());
  }, [refresh]);

  const freeEdgeList = useMemo(() => freeEdges(edges, workflows), [edges, workflows]);

  const create = useCallback(
    async (input: { name: string; description: string; edgeId: string }) => {
      const wf = await createWorkflow(projectKey, input);
      await refresh();
      return wf;
    },
    [projectKey, refresh]
  );

  const duplicate = useCallback(
    async (sourceKey: string, input: { name: string; description: string; edgeId: string }) => {
      const wf = await duplicateWorkflow(projectKey, sourceKey, input);
      await refresh();
      return wf;
    },
    [projectKey, refresh]
  );

  const changeEdge = useCallback(
    async (workflowKey: string, edgeId: string | null) => {
      await setWorkflowEdge(projectKey, workflowKey, edgeId);
      await refresh();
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

  return { workflows, edges, freeEdgeList, loading, error, refresh, create, duplicate, changeEdge, remove };
}
