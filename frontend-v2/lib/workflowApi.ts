"use client";

import { aiFetch } from "@/lib/aiAuth";

export type WorkflowStatus = "draft" | "active" | "archived";

/**
 * `domain.Workflow`. The v2 Workflow section is a **list/create shell** —
 * the visual React Flow editor (`frontend/components/workflow/*`,
 * `@xyflow/react`, tool registry, Python adapters, publish/deploy) is a
 * large separate port (see plan.md Phase 14). The backend has no rename for a
 * workflow; this client lists, creates, duplicates and deletes.
 * `GET`/`POST /v1/projects/{key}/workflows`.
 */
export interface Workflow {
  id: string;
  project_id: string;
  workflow_key: string;
  name: string;
  description: string;
  status: WorkflowStatus;
  /** The one Edge this workflow runs on; null only for a workflow made before the one-Edge rule. */
  edge_id: string | null;
  draft_json?: unknown;
  updated_at: string;
  created_at: string;
}

function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "workflow";
}

/** Best-effort node count from the draft graph (object or JSON string). */
export function workflowNodeCount(draft: unknown): number | null {
  let obj = draft;
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      return null;
    }
  }
  const nodes = (obj as { nodes?: unknown })?.nodes;
  return Array.isArray(nodes) ? nodes.length : null;
}

import type { ToolManifest } from "@/lib/workflowEditor/types";
import { duplicateDraft } from "@/lib/workflowEditor/duplicate";

/** `GET /v1/workflow-tools` — the static tool registry (no auth). */
export async function listWorkflowTools(): Promise<ToolManifest[]> {
  const res = await aiFetch(`/workflow-tools`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to load workflow tools");
  return Array.isArray(body?.data) ? (body.data as ToolManifest[]) : [];
}

/** `GET /v1/projects/{key}/workflows/{workflow_key}` — workflow + its current draft. */
export async function getWorkflow(projectKey: string, workflowKey: string): Promise<Workflow> {
  const res = await aiFetch(
    `/projects/${encodeURIComponent(projectKey)}/workflows/${encodeURIComponent(workflowKey)}`
  );
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to load workflow");
  return body.data as Workflow;
}

/**
 * `PUT .../workflows/{workflow_key}/draft` — optimistic lock on `updated_at`.
 * Returns the new lock timestamp; a stale `updated_at` is a 409.
 */
export async function saveWorkflowDraft(
  projectKey: string,
  workflowKey: string,
  body: { draft_json: unknown; updated_at?: string }
): Promise<{ updated_at: string }> {
  const res = await aiFetch(
    `/projects/${encodeURIComponent(projectKey)}/workflows/${encodeURIComponent(workflowKey)}/draft`,
    { method: "PUT", body }
  );
  const parsed = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 409) {
      throw new Error("This workflow was changed elsewhere — reload before saving again.");
    }
    throw new Error(parsed?.detail || parsed?.title || "Failed to save draft");
  }
  return (parsed?.data ?? parsed) as { updated_at: string };
}

export interface WorkflowVersion {
  id: string;
  workflow_id?: string;
  version_num: number;
  change_note?: string;
  runtime_hash?: string;
  created_at?: string;
  definition_json?: unknown;
}

const wf = (projectKey: string, workflowKey: string) =>
  `/projects/${encodeURIComponent(projectKey)}/workflows/${encodeURIComponent(workflowKey)}`;

/**
 * `POST .../workflows/{key}/validate` — server-side structural validation of a draft definition
 * (required config, dangling edges, etc.), run before every Deploy in `frontend`'s real
 * `openDeploy()` flow. Re-added 2026-09-17 after being deleted alongside the Packages tab removal
 * — that was a mistake: this endpoint has nothing to do with Packages, it's load-bearing for
 * Deploy.
 */
export async function validateWorkflowDefinition(
  projectKey: string,
  workflowKey: string,
  definitionJson: unknown
): Promise<{ valid: boolean; errors?: unknown[]; warnings?: unknown[] }> {
  const res = await aiFetch(`${wf(projectKey, workflowKey)}/validate`, {
    method: "POST",
    body: { definition_json: definitionJson },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Validation failed");
  return (body?.data ?? body) as { valid: boolean; errors?: unknown[]; warnings?: unknown[] };
}

/** `POST .../workflows/{key}/versions` — freeze the current definition as an immutable version. */
export async function publishWorkflowVersion(
  projectKey: string,
  workflowKey: string,
  body: { definition_json: unknown; change_note?: string }
): Promise<WorkflowVersion> {
  const res = await aiFetch(`${wf(projectKey, workflowKey)}/versions`, { method: "POST", body });
  const parsed = await res.json().catch(() => null);
  if (!res.ok) throw new Error(parsed?.detail || parsed?.title || "Failed to publish version");
  return parsed.data as WorkflowVersion;
}

export async function listWorkflowVersions(
  projectKey: string,
  workflowKey: string
): Promise<WorkflowVersion[]> {
  const res = await aiFetch(`${wf(projectKey, workflowKey)}/versions`);
  const parsed = await res.json().catch(() => null);
  if (!res.ok) throw new Error(parsed?.detail || parsed?.title || "Failed to load versions");
  return Array.isArray(parsed?.data) ? (parsed.data as WorkflowVersion[]) : [];
}

/**
 * `POST .../workflow-deployments` — deploy a published version to an Edge.
 * `parameter_values` carries per-camera-node bindings as
 * `{ "<nodeKey>.camera_key": "<edge camera key>" }` (edge_camera nodes only).
 */
export async function createDeployment(
  projectKey: string,
  body: {
    workflow_version_id: string;
    /** Optional: a deployment always runs on its workflow's own Edge. */
    edge_id?: string;
    parameter_values?: Record<string, string>;
    secret_bindings?: Record<string, unknown>;
  }
): Promise<{ id: string }> {
  const res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/workflow-deployments`, {
    method: "POST",
    body: { secret_bindings: {}, ...body },
  });
  const parsed = await res.json().catch(() => null);
  if (!res.ok) throw new Error(parsed?.detail || parsed?.title || "Failed to deploy");
  return parsed.data as { id: string };
}

/**
 * `POST .../workflows/{workflow_key}/quick-setup/generate-code` — the
 * internal LLM writes `main(event)` from the "describe your logic" text,
 * grounded in the **saved** draft's Node Setup. The server returns code only
 * after it passes the safety check, the Node Setup contract check and a
 * sandboxed dry-run; otherwise it answers 422 with the reasons.
 */
export async function generateQuickSetupCode(
  projectKey: string,
  workflowKey: string,
  input: { extraLogic: string }
): Promise<{ code: string; explanation?: string; warnings?: string[] }> {
  const res = await aiFetch(
    `/projects/${encodeURIComponent(projectKey)}/workflows/${encodeURIComponent(workflowKey)}/quick-setup/generate-code`,
    { method: "POST", body: { extra_logic: input.extraLogic } }
  );
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Code generation failed");
  return (body.data ?? body) as { code: string; explanation?: string; warnings?: string[] };
}

/** ai-service `quicksetup.LogicContext` — what `main(event)` can rely on. */
export interface LogicContext {
  event_kinds: Array<{ name: string; description: string; fields: string[] }>;
  cameras: Array<{
    node_key: string;
    camera_key?: string;
    zones: Array<{ id: string; name: string; trigger_mode: string; min_dwell_sec: number }>;
  }>;
  models: Array<{
    node_key: string;
    stage: string;
    task: string;
    tracking: boolean;
    trigger_model?: string;
    trigger_classes?: string[];
    model_name?: string;
    model_version?: number;
    pinned: boolean;
    resolved: boolean;
    class_names: string[];
    keypoint_count?: number;
  }>;
  /** Image Measure nodes (ADR 009); absent from ai-service before 0.1.13. */
  measures?: Array<{
    node_key: string;
    operation: string;
    reference_model: string;
    center_mode: string;
    group_count?: number;
    scale_method: string;
    scale_entered: boolean;
    every_n_frames: number;
  }>;
  events: Array<{
    node_key: string;
    event_type: string;
    payload_fields: Array<{ name: string; type?: string; required: boolean }>;
  }>;
  tools: Array<{ node_key: string; tool_type: string; functions: string[] }>;
  warnings: string[];
}

export interface LogicDescription {
  context: LogicContext;
  /** Prompt for any external LLM — the same contract the generator uses. */
  guide_prompt: string;
}

/**
 * `GET .../workflows/{workflow_key}/logic-context` — what logic generation
 * relies on for the saved draft (resolved model classes, zones, tracking,
 * connected tools) plus the matching external-LLM prompt.
 */
export async function getLogicContext(projectKey: string, workflowKey: string): Promise<LogicDescription> {
  const res = await aiFetch(
    `/projects/${encodeURIComponent(projectKey)}/workflows/${encodeURIComponent(workflowKey)}/logic-context`
  );
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to load the logic context");
  return (body?.data ?? body) as LogicDescription;
}

export async function listWorkflows(projectKey: string): Promise<Workflow[]> {
  const res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/workflows`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to load workflows");
  return Array.isArray(body?.data) ? (body.data as Workflow[]) : [];
}

/**
 * `PUT .../workflows/{workflow_key}/edge` — moves a workflow to another free Edge, or clears its Edge
 * (`null`) so the Edge is free again. Camera nodes lose their camera and zones. A 409 means an Edge that
 * already has a workflow, a draft changed elsewhere, or a deployment still on the current Edge.
 */
export async function setWorkflowEdge(
  projectKey: string,
  workflowKey: string,
  edgeId: string | null
): Promise<Workflow> {
  const res = await aiFetch(`${wf(projectKey, workflowKey)}/edge`, {
    method: "PUT",
    body: { edge_id: edgeId ?? "" },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to change the Edge");
  return body.data as Workflow;
}

/**
 * `DELETE /v1/projects/{key}/workflows/{workflow_key}` — owners and admins only. "deleted" means it is
 * gone; "archived" means it had been deployed, so its history is kept and it is only hidden from the
 * list. A workflow with a deployment that is not removed yet is a 409.
 */
export async function deleteWorkflow(
  projectKey: string,
  workflowKey: string
): Promise<"deleted" | "archived"> {
  const res = await aiFetch(wf(projectKey, workflowKey), { method: "DELETE" });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to delete workflow");
  return body?.data?.outcome === "archived" ? "archived" : "deleted";
}

/**
 * Copy a workflow's current draft into a new workflow in the same project, for the free Edge it is
 * given. Zones and the camera choice are cleared and its Camera nodes point at the new Edge (see
 * `duplicateDraft`); the source is untouched.
 * Reads the source fresh so a stale list row cannot copy an old draft.
 */
export async function duplicateWorkflow(
  projectKey: string,
  sourceKey: string,
  input: { name: string; description: string; edgeId: string }
): Promise<Workflow> {
  const source = await getWorkflow(projectKey, sourceKey);
  const created = await createWorkflow(projectKey, input);
  if (source.draft_json != null) {
    await saveWorkflowDraft(projectKey, created.workflow_key, {
      draft_json: duplicateDraft(source.draft_json, input.edgeId),
      updated_at: created.updated_at,
    });
  }
  return created;
}

/**
 * `workflow_key` must be unique in the project — derived from the name and
 * retried with a numeric suffix on 409, same as `createProject`.
 */
export async function createWorkflow(
  projectKey: string,
  input: { name: string; description: string; edgeId: string }
): Promise<Workflow> {
  const baseKey = slugify(input.name);
  let key = baseKey;
  let res: Response | null = null;
  let body: { data?: Workflow; detail?: string; title?: string } | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/workflows`, {
      method: "POST",
      body: {
        workflow_key: key,
        name: input.name.trim(),
        description: input.description.trim(),
        edge_id: input.edgeId,
      },
    });
    body = await res.json().catch(() => null);
    if (res.status !== 409) break;
    key = `${baseKey}-${Math.floor(1000 + Math.random() * 9000)}`;
  }

  if (!res || !res.ok || !body?.data) {
    throw new Error(body?.detail || body?.title || "Failed to create workflow");
  }
  return body.data;
}
