"use client";

import { aiFetch } from "@/lib/aiAuth";

export type PersistenceMode = "none" | "full_payload" | "aggregate_only";

/**
 * `domain.WorkflowEvent` — a retained Workflow Event. `payload` is present
 * only when the published Event Output contract uses `full_payload`.
 * `GET /v1/projects/{key}/events` (paginated: `data`/`total`/`limit`/`offset`).
 */
export interface WorkflowEvent {
  event_id: string;
  event_type: string;
  occurred_at: string;
  received_at: string;
  workflow_version_id: string;
  deployment_id: string;
  edge_id: string;
  edge_key: string;
  edge_name: string;
  schema_version: number;
  persistence_mode: PersistenceMode;
  source?: { node_id?: string; tool_key?: string; camera_id?: string };
  payload?: Record<string, unknown>;
}

export interface EventField {
  name: string;
  type: string;
  required: boolean;
}

export interface EventCatalogEntry {
  event_type: string;
  schema_version: number;
  count: number;
  first_seen: string;
  last_seen: string;
  fields?: EventField[];
}

export interface EventEvidence {
  id: string;
  event_id: string;
  kind: "snapshot" | "object_crop" | "video";
  status: "processing" | "ready" | "failed";
  content_type: string;
  size_bytes: number;
  created_at: string;
  url?: string; // presigned — safe to use directly
}

export interface EventPage {
  events: WorkflowEvent[];
  total: number;
  limit: number;
  offset: number;
}

export interface EventFilters {
  eventType?: string;
  cameraKey?: string;
  edgeKey?: string;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.detail || body?.title || fallback;
}

export async function listEvents(
  projectKey: string,
  opts: EventFilters & { limit: number; offset: number }
): Promise<EventPage> {
  const params = new URLSearchParams({
    limit: String(opts.limit),
    offset: String(opts.offset),
  });
  if (opts.eventType) params.set("event_type", opts.eventType);
  if (opts.cameraKey) params.set("camera_key", opts.cameraKey);
  if (opts.edgeKey) params.set("edge_key", opts.edgeKey);

  const res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/events?${params}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(await readError(res, "Failed to load events"));
  return {
    events: Array.isArray(body?.data) ? (body.data as WorkflowEvent[]) : [],
    total: Number(body?.total) || 0,
    limit: Number(body?.limit) || opts.limit,
    offset: Number(body?.offset) || opts.offset,
  };
}

export async function listEventCatalog(projectKey: string): Promise<EventCatalogEntry[]> {
  const res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/events/catalog`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(await readError(res, "Failed to load event catalog"));
  return Array.isArray(body?.data) ? (body.data as EventCatalogEntry[]) : [];
}

export async function listEventEvidence(
  projectKey: string,
  eventId: string
): Promise<EventEvidence[]> {
  const res = await aiFetch(
    `/projects/${encodeURIComponent(projectKey)}/events/${encodeURIComponent(eventId)}/evidence`
  );
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(await readError(res, "Failed to load evidence"));
  return Array.isArray(body?.data) ? (body.data as EventEvidence[]) : [];
}
