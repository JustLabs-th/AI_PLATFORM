"use client";

/**
 * Edge-camera Live Preview signaling, ported from `frontend/lib/cameraCaptureApi.ts`
 * (trimmed to what the dataset "Edge Camera" capture tab needs: create/stop a
 * live session and exchange WebRTC offer/answer/ICE signals). The AI-overlay
 * and server-side frame-polling paths from the original are not ported — this
 * tab only needs the raw WebRTC track to draw one frame from.
 *
 * Backend: `ai-service/internal/handler/http/live_preview_handler.go`.
 */

import { aiFetch } from "@/lib/aiAuth";

export type LiveSessionStatus = "pending" | "active" | "failed" | "stopped" | "expired";

export interface LiveSessionAccepted {
  id: string;
  status: LiveSessionStatus;
  expires_at: string;
}

export interface LiveSessionState {
  id: string;
  status: LiveSessionStatus;
  error_code?: string;
  error_message?: string;
}

export interface LiveOverlayObject {
  track_id: number;
  class_id: number;
  class_name: string;
  confidence: number;
  bbox: [number, number, number, number]; // normalized x,y,w,h
}
export interface LiveOverlayZone {
  id: string;
  name: string;
  polygon: Array<{ x: number; y: number }>;
}
export interface LiveOverlayMetadata {
  frame_num: number;
  objects: LiveOverlayObject[];
  /** Pose people (a pose model in the primary slot); untrusted, see parsePoseOverlayPeople. */
  people?: unknown;
  zones: LiveOverlayZone[];
}

export interface LiveSignal {
  sequence?: number;
  kind: "offer" | "answer" | "ice" | "overlay";
  sdp?: string;
  candidate?: string;
  mline?: number;
  metadata?: LiveOverlayMetadata;
}

export interface LiveSignalsResult {
  signals: LiveSignal[] | null;
  status: LiveSessionStatus;
}

export interface LivePreviewOptions {
  /** "still" is a raw preview at the camera's own resolution, for grabbing one frame. */
  mode?: "raw" | "ai" | "still";
  deploymentId?: string;
}

export class CameraCaptureApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = "CameraCaptureApiError";
  }
}

async function request<T>(
  path: string,
  init?: { method?: string; body?: unknown; signal?: AbortSignal }
): Promise<T> {
  const response = await aiFetch(path, init);
  const text = await response.text();
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { detail: text };
  }
  if (!response.ok) {
    const detail = body as { detail?: string; title?: string; message?: string };
    throw new CameraCaptureApiError(
      detail?.detail || detail?.title || detail?.message || `Request failed (${response.status})`,
      response.status
    );
  }
  return body && typeof body === "object" && "data" in body
    ? (body as { data: T }).data
    : (body as T);
}

const project = (key: string) => `/projects/${encodeURIComponent(key)}`;
const camera = (projectKey: string, cameraId: string) =>
  `${project(projectKey)}/cameras/${encodeURIComponent(cameraId)}`;

export const cameraCaptureApi = {
  createLiveSession: (projectKey: string, cameraId: string, options: LivePreviewOptions = {}) => {
    const params = new URLSearchParams({ mode: options.mode || "raw" });
    if (options.deploymentId) params.set("deployment_id", options.deploymentId);
    return request<LiveSessionAccepted>(
      `${camera(projectKey, cameraId)}/live-sessions?${params}`,
      { method: "POST" }
    );
  },
  getLiveSession: (projectKey: string, id: string) =>
    request<LiveSessionState>(`${project(projectKey)}/live-sessions/${encodeURIComponent(id)}`),
  stopLiveSession: (projectKey: string, id: string) =>
    request<void>(`${project(projectKey)}/live-sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  getLiveSignals: (projectKey: string, id: string, after: number, signal?: AbortSignal) =>
    request<LiveSignalsResult>(
      `${project(projectKey)}/live-sessions/${encodeURIComponent(id)}/signals?after=${after}`,
      { signal }
    ),
  postLiveSignal: (projectKey: string, id: string, sig: LiveSignal) =>
    request<{ accepted: boolean }>(
      `${project(projectKey)}/live-sessions/${encodeURIComponent(id)}/signals`,
      { method: "POST", body: sig }
    ),
};
