"use client";

/**
 * Minimal edge-camera enumeration for the dataset "Edge Camera" capture tab.
 * Ported/trimmed from `frontend/lib/workflowApi.ts` (`listEdges` + `getEdge`).
 * Cameras come from each Edge's latest heartbeat, so the list is only as fresh
 * as the Edge's last check-in.
 *
 * Backend: `GET /v1/projects/{key}/edges`, `GET /v1/projects/{key}/edges/{edge_key}`.
 */

import { aiFetch } from "@/lib/aiAuth";

export interface EdgeCamera {
  id: string;
  edge_id: string;
  camera_key: string;
  enabled: boolean;
  status?: string;
  last_seen_at?: string;
}

export interface WorkflowEdge {
  id: string;
  edge_key: string;
  name: string;
  status: string;
  cameras?: EdgeCamera[];
}

export type EdgeCameraOption = EdgeCamera & { edgeName: string };

async function getData<T>(path: string): Promise<T> {
  const res = await aiFetch(path);
  const text = await res.text();
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { detail: text };
  }
  if (!res.ok) {
    const d = body as { detail?: string; title?: string };
    throw new Error(d?.detail || d?.title || `Request failed (${res.status})`);
  }
  return body && typeof body === "object" && "data" in body
    ? (body as { data: T }).data
    : (body as T);
}

/**
 * Every enabled camera across the project's Edges, de-duplicated by
 * `edge_id:camera_key` (heartbeat records can be replaced by the backend).
 */
export async function listEdgeCameras(projectKey: string): Promise<EdgeCameraOption[]> {
  const key = encodeURIComponent(projectKey);
  const rows = await getData<WorkflowEdge[]>(`/projects/${key}/edges`);
  const details = await Promise.all(
    rows.map((edge) => getData<WorkflowEdge>(`/projects/${key}/edges/${encodeURIComponent(edge.edge_key)}`))
  );
  const byKey = new Map<string, EdgeCameraOption>();
  for (const edge of details) {
    for (const cam of edge.cameras ?? []) {
      if (!cam.enabled) continue;
      byKey.set(`${cam.edge_id}:${cam.camera_key}`, { ...cam, edgeName: edge.name });
    }
  }
  return [...byKey.values()];
}
