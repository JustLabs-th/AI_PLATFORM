"use client";

import { useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { DeploymentList } from "@/components/projects/workflow/editor/DeploymentList";
import { DeploymentStatusView } from "@/components/projects/workflow/editor/DeploymentStatusView";
import { useDeploymentStatusTab } from "@/hooks/useDeploymentStatusTab";
import type { WorkflowDeployment } from "@/lib/deploymentsApi";

interface DeployStatusTabProps {
  projectKey: string;
  workflowKey: string;
  active: boolean;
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
      <DeploymentList
        deployments={deployments}
        edges={edges}
        versions={versions}
        selectedId={selectedId}
        stoppingId={stoppingId}
        onSelect={setSelectedId}
        onStop={(deployment) => {
          setStopError("");
          setStopTarget(deployment);
        }}
      />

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
