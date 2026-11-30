"use client";

import { useCallback, useEffect, useState } from "react";
import { listDeployments, stopDeployment, type WorkflowDeployment } from "@/lib/deploymentsApi";
import { listWorkflowVersions, type WorkflowVersion } from "@/lib/workflowApi";
import { listProjectEdges, type ProjectEdge } from "@/lib/projectEdgesApi";

const ACTIVE_STATUSES = new Set(["pending", "deploying", "building_runtime", "downloading", "installing", "starting"]);
// remove_pending: a stop/removal was already requested and only the Edge's acknowledgement is missing, so
// there is nothing left to stop (the backend ignores further updates in that state).
export const TERMINAL_DEPLOYMENT_STATUSES = new Set(["stopped", "failed", "removed", "remove_pending"]);
const POLL_INTERVAL_MS = 5000;

/**
 * Polls every 5s for this Workflow's deployments (scoped by intersecting
 * `workflow-deployments` with this Workflow's own published version ids —
 * the deployments endpoint is project-wide, not per-workflow), auto-selecting
 * the newest still-converging one so a fresh Deploy is immediately visible.
 */
export function useDeploymentStatusTab(projectKey: string, workflowKey: string, active: boolean) {
  const [loading, setLoading] = useState(false);
  const [deployments, setDeployments] = useState<WorkflowDeployment[]>([]);
  const [versions, setVersions] = useState<WorkflowVersion[]>([]);
  const [edges, setEdges] = useState<ProjectEdge[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [versionList, allDeployments, edgeList] = await Promise.all([
        listWorkflowVersions(projectKey, workflowKey),
        listDeployments(projectKey),
        listProjectEdges(projectKey),
      ]);
      const versionIds = new Set(versionList.map((v) => v.id));
      const scoped = allDeployments.filter((d) => versionIds.has(d.workflow_version_id));
      const sorted = [...scoped].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
      setVersions(versionList);
      setDeployments(sorted);
      setEdges(edgeList);
      setLoadError(false);
      setSelectedId((current) => {
        const currentDeployment = sorted.find((d) => d.id === current);
        const newestActive = sorted.find((d) => ACTIVE_STATUSES.has(d.status));
        if (
          newestActive &&
          (!currentDeployment ||
            (newestActive.id !== currentDeployment.id &&
              (newestActive.updated_at || "") > (currentDeployment.updated_at || "")))
        ) {
          return newestActive.id;
        }
        if (currentDeployment) return currentDeployment.id;
        return (newestActive || sorted[0])?.id || null;
      });
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [projectKey, workflowKey]);

  useEffect(() => {
    if (!active) return;
    Promise.resolve().then(() => {
      setLoading(true);
      setLoadError(false);
      void refresh();
    });
    const timer = window.setInterval(() => void refresh(), POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [active, refresh]);

  const stop = useCallback(
    async (deploymentId: string) => {
      await stopDeployment(projectKey, deploymentId);
      setDeployments((current) =>
        current.map((d) => (d.id === deploymentId ? { ...d, status: "stopped" } : d))
      );
    },
    [projectKey]
  );

  return { loading, deployments, versions, edges, selectedId, setSelectedId, loadError, stop };
}
