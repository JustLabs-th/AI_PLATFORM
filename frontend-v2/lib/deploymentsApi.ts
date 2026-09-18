"use client";

import { aiFetch } from "@/lib/aiAuth";

export type DeploymentStatus =
  | "pending"
  | "deploying"
  | "deployed"
  | "running"
  | "stopped"
  | "failed"
  | "offline"
  | "remove_pending"
  | "removed";

/** `domain.WorkflowDeployment` — links a published Workflow version to an Edge. */
export interface WorkflowDeployment {
  id: string;
  project_id: string;
  workflow_version_id: string;
  edge_id: string;
  model_version_id?: string;
  status: DeploymentStatus;
  last_error?: string;
  last_heartbeat_at?: string | null;
  created_at: string;
  updated_at: string;
}

export async function listDeployments(projectKey: string): Promise<WorkflowDeployment[]> {
  const res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/workflow-deployments`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to load deployments");
  return Array.isArray(body?.data) ? (body.data as WorkflowDeployment[]) : [];
}

/** `POST .../workflow-deployments/{id}/stop` — stop every active deployment on an Edge before reassigning it. */
export async function stopDeployment(projectKey: string, deploymentId: string): Promise<void> {
  const res = await aiFetch(
    `/projects/${encodeURIComponent(projectKey)}/workflow-deployments/${encodeURIComponent(deploymentId)}/stop`,
    { method: "POST" }
  );
  if (!res.ok && res.status !== 204) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail || body?.title || "Failed to stop deployment");
  }
}
