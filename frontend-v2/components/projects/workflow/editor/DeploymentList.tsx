"use client";

import { deploymentEdgeLabel, relativeTime } from "@/lib/deploymentLabels";
import { TERMINAL_DEPLOYMENT_STATUSES } from "@/hooks/useDeploymentStatusTab";
import type { WorkflowDeployment } from "@/lib/deploymentsApi";
import type { ProjectEdge } from "@/lib/projectEdgesApi";
import type { WorkflowVersion } from "@/lib/workflowApi";

const STATUS_BADGE: Record<string, string> = {
  running: "badge-success",
  deployed: "badge-success",
  failed: "badge-error",
  stopped: "badge-ghost",
};

interface DeploymentListProps {
  deployments: WorkflowDeployment[];
  edges: ProjectEdge[];
  versions: WorkflowVersion[];
  selectedId: string | null;
  stoppingId: string | null;
  onSelect: (id: string) => void;
  onStop: (deployment: WorkflowDeployment) => void;
}

/**
 * One row per deployment: pick it, or stop it while it is still active. A daisyUI `list` (not `menu`):
 * `menu` expects a single link or button per item and does not constrain the item width, so a long label
 * widened every row and pushed the Stop buttons out of the card. In a `list-row` the first column grows and
 * truncates; the Stop button keeps its own column.
 */
export function DeploymentList({ deployments, edges, versions, selectedId, stoppingId, onSelect, onStop }: DeploymentListProps) {
  return (
    <ul className="list w-full shrink-0 overflow-hidden rounded-box border border-base-300 bg-base-100 md:w-72">
      {deployments.map((deployment) => {
        const edge = edges.find((e) => e.id === deployment.edge_id);
        const version = versions.find((v) => v.id === deployment.workflow_version_id);
        const label = deploymentEdgeLabel(edge, deployment.edge_id);
        const canStop = !TERMINAL_DEPLOYMENT_STATUSES.has(deployment.status);
        const isSelected = selectedId === deployment.id;
        return (
          <li key={deployment.id} className={`list-row items-center p-2 ${isSelected ? "bg-base-200" : ""}`}>
            <button
              type="button"
              onClick={() => onSelect(deployment.id)}
              aria-current={isSelected ? "true" : undefined}
              className="list-col-grow flex min-w-0 flex-col items-start gap-0.5 text-left"
            >
              <span className="flex w-full min-w-0 items-center gap-1.5">
                <span className="min-w-0 truncate text-sm font-semibold" title={label}>
                  {label}
                </span>
                <span className={`badge badge-xs shrink-0 ${STATUS_BADGE[deployment.status] ?? "badge-ghost"}`}>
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
                onClick={() => onStop(deployment)}
                className="btn btn-ghost btn-xs shrink-0 text-error"
              >
                Stop
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
