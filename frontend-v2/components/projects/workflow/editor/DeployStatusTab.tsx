"use client";

import { useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { DeploymentStatusView } from "@/components/projects/workflow/editor/DeploymentStatusView";
import { useDeploymentStatusTab, TERMINAL_DEPLOYMENT_STATUSES } from "@/hooks/useDeploymentStatusTab";
import type { WorkflowDeployment } from "@/lib/deploymentsApi";

interface DeployStatusTabProps {
  projectKey: string;
  workflowKey: string;
  active: boolean;
}

const STATUS_BADGE: Record<string, string> = {
  running: "badge-success",
  deployed: "badge-success",
  failed: "badge-error",
  stopped: "badge-ghost",
};

function relativeTime(iso?: string): string {
  if (!iso) return "";
  const diffMin = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}

export function DeployStatusTab({ projectKey, workflowKey, active }: DeployStatusTabProps) {
  const { loading, deployments, versions, edges, selectedId, setSelectedId, loadError, stop } =
    useDeploymentStatusTab(projectKey, workflowKey, active);
  const [stopTarget, setStopTarget] = useState<WorkflowDeployment | null>(null);
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const [stopError, setStopError] = useState("");

  const confirmStop = async () => {
    if (!stopTarget || stoppingId) return;
    setStoppingId(stopTarget.id);
    setStopError("");
    try {
      await stop(stopTarget.id);
      setStopTarget(null);
    } catch (err) {
      setStopError(err instanceof Error ? err.message : "Failed to stop deployment.");
    } finally {
      setStoppingId(null);
    }
  };

  if (loading && deployments.length === 0) {
    return (
      <div className="flex items-center justify-center py-16">
        <span className="loading loading-spinner loading-lg text-primary" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div role="alert" className="alert alert-error">
        <span className="text-sm">Failed to load deployments.</span>
      </div>
    );
  }

  if (deployments.length === 0) {
    return (
      <div role="alert" className="alert alert-info">
        <span className="text-sm">No deployments yet. Use Review &amp; Deploy above to send this Automation to an Edge.</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 md:flex-row">
      <ul className="menu w-full shrink-0 rounded-box border border-base-300 bg-base-100 p-1 md:w-72">
        {deployments.map((deployment) => {
          const edge = edges.find((e) => e.id === deployment.edge_id);
          const version = versions.find((v) => v.id === deployment.workflow_version_id);
          const canStop = !TERMINAL_DEPLOYMENT_STATUSES.has(deployment.status);
          return (
            <li key={deployment.id}>
              <div className={`flex items-center justify-between gap-2 ${selectedId === deployment.id ? "active" : ""}`}>
                <button
                  type="button"
                  onClick={() => setSelectedId(deployment.id)}
                  className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left"
                >
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-sm font-semibold">
                      {edge?.name || edge?.edge_key || deployment.edge_id}
                    </span>
                    <span className={`badge badge-xs ${STATUS_BADGE[deployment.status] ?? "badge-ghost"}`}>
                      {deployment.status}
                    </span>
                  </span>
                  <span className="text-xs text-base-content/50">
                    {version ? `v${version.version_num}` : ""} &middot; {relativeTime(deployment.updated_at)}
                  </span>
                </button>
                {canStop && (
                  <button
                    type="button"
                    disabled={stoppingId === deployment.id}
                    onClick={() => {
                      setStopError("");
                      setStopTarget(deployment);
                    }}
                    className="btn btn-ghost btn-xs text-error"
                  >
                    Stop
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="min-w-0 flex-1">
        {selectedId ? (
          <DeploymentStatusView deploymentId={selectedId} />
        ) : (
          <div role="alert" className="alert alert-info">
            <span className="text-sm">Select a deployment to view its status.</span>
          </div>
        )}
      </div>

      <Dialog
        open={Boolean(stopTarget)}
        onClose={() => stoppingId === null && setStopTarget(null)}
        title="Stop this deployment?"
        actions={
          <>
            <button
              type="button"
              disabled={stoppingId !== null}
              onClick={() => setStopTarget(null)}
              className="btn btn-ghost btn-sm"
            >
              Keep running
            </button>
            <button
              type="button"
              disabled={stoppingId !== null}
              onClick={() => void confirmStop()}
              className="btn btn-error btn-sm"
            >
              {stoppingId === stopTarget?.id && <span className="loading loading-spinner loading-xs" />}
              Stop deployment
            </button>
          </>
        }
      >
        <p className="text-sm">
          This will stop the Workflow on{" "}
          {edges.find((e) => e.id === stopTarget?.edge_id)?.name || "the selected Edge"}. Stop every active
          deployment on this Edge before reassigning it.
        </p>
        {stopError && (
          <div role="alert" className="alert alert-error mt-3">
            <span className="text-sm">{stopError}</span>
          </div>
        )}
      </Dialog>
    </div>
  );
}
