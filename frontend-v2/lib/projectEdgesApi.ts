"use client";

import { aiFetch } from "@/lib/aiAuth";

/**
 * `domain.Edge` (browser-facing — token hash omitted). The project Edge
 * section is **read-only monitoring**: assign/register/rotate/delete live in
 * the admin Edge Registry, matching `frontend`'s EdgeTab.
 * `GET /v1/projects/{key}/edges` (list, no cameras) +
 * `GET /v1/projects/{key}/edges/{edge_key}` (detail, redacted cameras).
 */
export interface ProjectEdge {
  id: string;
  project_id?: string;
  edge_key: string;
  name: string;
  edge_model?: string;
  serial_number?: string;
  device_type?: string;
  platform?: string;
  app_version?: string;
  status?: string; // online | offline
  access_status?: string; // active | disabled
  last_heartbeat_at?: string | null;
  last_heartbeat_ip?: string | null;
  last_heartbeat_meta?: string | Record<string, unknown> | null;
  created_at: string;
}

export interface EdgeCameraStatus {
  id: string;
  edge_id: string;
  camera_key: string;
  name: string;
  enabled: boolean;
  status?: string;
}

export type EdgeWithCameras = ProjectEdge & { cameras?: EdgeCameraStatus[] };

async function getData<T>(path: string, fallback: string): Promise<T> {
  const res = await aiFetch(path);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || fallback);
  return (body?.data ?? null) as T;
}

export function listProjectEdges(projectKey: string): Promise<ProjectEdge[]> {
  return getData<ProjectEdge[]>(
    `/projects/${encodeURIComponent(projectKey)}/edges`,
    "Failed to load edge devices"
  ).then((rows) => rows ?? []);
}

export function getEdgeWithCameras(projectKey: string, edgeKey: string): Promise<EdgeWithCameras> {
  return getData<EdgeWithCameras>(
    `/projects/${encodeURIComponent(projectKey)}/edges/${encodeURIComponent(edgeKey)}`,
    "Failed to load edge detail"
  );
}

/**
 * `last_heartbeat_meta` arrives as an object, a JSON string, or a
 * base64-encoded JSON string — best-effort decode to `{}`.
 */
export function decodeHeartbeatMeta(
  raw: ProjectEdge["last_heartbeat_meta"]
): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === "object") return raw;
  try {
    return JSON.parse(atob(raw)) as Record<string, unknown>;
  } catch {
    try {
      return JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
}
