import { aiFetch } from "@/lib/aiAuth";

export type ProjectStatus = "pending" | "active" | "rejected";

// Matches ai-service's CreateProjectInput enum exactly
// (ai-service/internal/handler/http/dashboard_handler.go) — the original
// frontend's option list included "pose_estimation", which the backend has
// never accepted (its enum is "pose"); do not reintroduce that mismatch.
export type ProjectTaskType =
  | "object_detection"
  | "classification"
  | "segmentation"
  | "pose"
  | "obb";

export const TASK_TYPE_OPTIONS: { value: ProjectTaskType; label: string }[] = [
  { value: "object_detection", label: "Object Detection" },
  { value: "classification", label: "Classification" },
  { value: "segmentation", label: "Segmentation" },
  { value: "pose", label: "Pose Estimation" },
  { value: "obb", label: "Oriented Bounding Box" },
];

export function taskTypeLabel(value: string): string {
  return TASK_TYPE_OPTIONS.find((option) => option.value === value)?.label ?? value;
}

export interface Project {
  id: string;
  project_key: string;
  name: string;
  description: string;
  status: ProjectStatus;
  task_type: ProjectTaskType;
  department: string;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface DeviceInfo {
  device: string;
  cuda_available: boolean;
  gpu_name?: string;
  gpu_count: number;
  torch_version: string;
}

interface CreateProjectPayload {
  project_key: string;
  name: string;
  description: string;
  task_type: ProjectTaskType;
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.detail || body?.title || fallback;
}

/** GET /v1/projects/{key} — 404/403 both come back as a thrown error; the caller can't (and per the backend's own design, shouldn't) distinguish "doesn't exist" from "exists in another department" from the response alone. */
export async function getProjectByKey(projectKey: string): Promise<Project> {
  const res = await aiFetch(`/projects/${projectKey}`);
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to load project"));
  return body.data as Project;
}

/** GET /v1/projects — paginated; a single page of up to 100 is enough for the current scale. */
export async function listProjects(): Promise<Project[]> {
  const res = await aiFetch("/projects?limit=100&offset=0");
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to load projects"));
  return (body.data ?? []) as Project[];
}

/**
 * POST /v1/projects. `project_key` must be globally unique — retries with a
 * random numeric suffix on 409 (same recovery the original frontend used;
 * there is no reasonable way to ask the user for a different key when the
 * key itself is a derived, invisible slug, not something they typed).
 */
export async function createProject(payload: {
  name: string;
  description: string;
  taskType: ProjectTaskType;
}): Promise<Project> {
  const baseKey = slugify(payload.name);
  let key = baseKey;
  let res: Response | null = null;
  let body: { data?: Project; detail?: string; title?: string } | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    const create: CreateProjectPayload = {
      project_key: key,
      name: payload.name.trim(),
      description: payload.description.trim(),
      task_type: payload.taskType,
    };
    res = await aiFetch("/projects", { method: "POST", body: create });
    body = await res.json();
    if (res.status !== 409) break;
    key = `${baseKey}-${Math.floor(1000 + Math.random() * 9000)}`;
  }

  if (!res || !res.ok || !body?.data) {
    throw new Error(body?.detail || body?.title || "Failed to create project");
  }
  return body.data;
}

/** DELETE /v1/projects/{key} — cascades to everything under the project on the backend. */
export async function deleteProject(projectKey: string): Promise<void> {
  const res = await aiFetch(`/projects/${projectKey}`, { method: "DELETE" });
  if (!res.ok && res.status !== 204) {
    throw new Error(await readErrorMessage(res, "Failed to delete project"));
  }
}

/** GET /v1/projects/{key}/datasets — used for a per-card dataset count only; discards the list itself. */
export async function countProjectDatasets(projectKey: string): Promise<number> {
  const res = await aiFetch(`/projects/${projectKey}/datasets`);
  if (!res.ok) throw new Error("Failed to load dataset count");
  const body = await res.json();
  return Array.isArray(body.data) ? body.data.length : 0;
}

/** GET /v1/users — paginated defensively; the common case is well under one page. */
export async function listAllUserNames(): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const limit = 200;
  let offset = 0;
  for (let i = 0; i < 10; i++) {
    const res = await aiFetch(`/users?limit=${limit}&offset=${offset}`);
    if (!res.ok) break;
    const body = await res.json();
    const data: { id: string; name: string }[] = body.data ?? [];
    data.forEach((u) => map.set(u.id, u.name));
    const total = Number(body.total) || 0;
    offset += limit;
    if (data.length === 0 || offset >= total) break;
  }
  return map;
}

/** GET /v1/system/device-info — one entry per registered GPU worker; only the first is shown. */
export async function getPrimaryDeviceInfo(): Promise<DeviceInfo | null> {
  const res = await aiFetch("/system/device-info");
  if (!res.ok) return null;
  const body = await res.json();
  const list: DeviceInfo[] = Array.isArray(body?.data) ? body.data : [];
  return list[0] ?? null;
}

// project_key must be unique + URL-safe — kept invisible to the user,
// derived from the name they type. Collisions are handled with a
// retry-with-suffix in createProject, not by asking the user again.
function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return base || "project";
}
