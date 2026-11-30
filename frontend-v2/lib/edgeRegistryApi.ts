import { aiFetch } from "@/lib/aiAuth";

// Ported from frontend/lib/edgeRegistryApi.ts — same `/admin/edges*` contract.
// This is the system-wide registry (any Edge, any project), distinct from
// `lib/projectEdgesApi.ts` which only lists Edges already assigned to one
// project.
export interface RegistryEdge {
  id: string;
  project_id?: string;
  project_key?: string;
  project_name?: string;
  edge_key: string;
  name: string;
  edge_model: string;
  serial_number?: string;
  device_type: string;
  status: string;
  access_status: "active" | "disabled";
  assigned_at?: string;
  last_heartbeat_at?: string;
  /** Address the Edge reported on its last heartbeat. */
  last_heartbeat_ip?: string;
  platform?: string;
  app_version?: string;
  /** Last heartbeat body (object or base64 JSON) — read it with `parseEdgeResources`. */
  last_heartbeat_meta?: unknown;
  cameras?: Array<{ id: string; camera_key: string; enabled: boolean; status?: string }>;
}

export interface RegisterEdgeInput {
  edge_key: string;
  name: string;
  edge_model: string;
  serial_number: string;
  device_type: string;
  project_key?: string;
}

interface Envelope<T> {
  data: T;
  token?: string;
}

async function request<T>(path: string, options?: { method?: string; body?: unknown }): Promise<T> {
  const response = await aiFetch(`/admin/edges${path}`, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body?.detail || body?.title || body?.error || "Request failed");
  }
  return body as T;
}

export async function listRegistryEdges(): Promise<RegistryEdge[]> {
  const body = await request<Envelope<RegistryEdge[]>>("?limit=500");
  return Array.isArray(body.data) ? body.data : [];
}

/** Response carries a one-time bearer token for the Edge Agent — shown once, never persisted. */
export async function registerEdge(input: RegisterEdgeInput): Promise<Envelope<RegistryEdge>> {
  return request<Envelope<RegistryEdge>>("", { method: "POST", body: input });
}

export function assignEdge(edgeKey: string, projectKey: string): Promise<unknown> {
  return request(`/${encodeURIComponent(edgeKey)}/assignment`, {
    method: "PUT",
    body: { project_key: projectKey },
  });
}

export function unassignEdge(edgeKey: string): Promise<unknown> {
  return request(`/${encodeURIComponent(edgeKey)}/assignment`, { method: "DELETE" });
}

export function setEdgeAccess(edgeKey: string, accessStatus: "active" | "disabled"): Promise<unknown> {
  return request(`/${encodeURIComponent(edgeKey)}/access`, {
    method: "PATCH",
    body: { access_status: accessStatus },
  });
}

/** Changes only the display name; edge_key (the identity) stays the same. */
export function renameEdge(edgeKey: string, name: string): Promise<unknown> {
  return request(`/${encodeURIComponent(edgeKey)}`, { method: "PATCH", body: { name } });
}

/** Rotating a token immediately invalidates the previous one — the returned token is shown once. */
export function rotateEdgeToken(edgeKey: string): Promise<Envelope<RegistryEdge>> {
  return request<Envelope<RegistryEdge>>(`/${encodeURIComponent(edgeKey)}/rotate-token`, {
    method: "POST",
  });
}

export function deleteRegistryEdge(edgeKey: string): Promise<unknown> {
  return request(`/${encodeURIComponent(edgeKey)}`, { method: "DELETE" });
}
