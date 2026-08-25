'use client';

// Typed API module for both camera-capture flows against a registered Edge
// camera: one-shot capture (POST .../capture-requests, existing) and
// Edge-camera Live Preview (POST .../live-sessions, plan.md §7.1). Owns
// endpoint paths, DTOs, envelope unwrapping, and error conversion per
// CLAUDE.md's API Layer rules — components must not construct these paths
// or parse response envelopes themselves.

import { aiFetch } from '@/lib/aiAuth';

export type CaptureRequestStatus = 'pending' | 'in_progress' | 'succeeded' | 'failed' | 'timeout';

export interface CaptureStatus {
  id: string;
  status?: CaptureRequestStatus;
  image_url?: string;
  error_code?: string;
  error_message?: string;
  dataset_id?: string;
}

export type LiveSessionStatus = 'pending' | 'active' | 'failed' | 'stopped' | 'expired';

export interface LiveSessionAccepted {
  id: string;
  status: LiveSessionStatus;
  expires_at: string;
}

export interface LivePreviewOptions {
  mode?: 'raw' | 'ai';
  deploymentId?: string;
}

export interface LiveSessionState {
  id: string;
  status: LiveSessionStatus;
  error_code?: string;
  error_message?: string;
}

export interface LiveSignal {
  sequence?: number;
  kind: 'offer' | 'answer' | 'ice' | 'overlay';
  sdp?: string;
  candidate?: string;
  mline?: number;
  metadata?: LiveOverlayMetadata;
}

export interface LiveOverlayObject {
  track_id: number;
  class_id: number;
  class_name: string;
  confidence: number;
  bbox: [number, number, number, number];
}

export interface LiveOverlayZone {
  id: string;
  name: string;
  polygon: Array<{ x: number; y: number }>;
}

export interface LiveOverlayMetadata {
  deployment_id: string;
  camera_key: string;
  frame_num: number;
  objects: LiveOverlayObject[];
  zones: LiveOverlayZone[];
}

export interface LiveSignalsResult {
  signals: LiveSignal[] | null;
  status: LiveSessionStatus;
}

export type LiveFrameResult =
  | { kind: 'frame'; blob: Blob; sequence: number }
  | { kind: 'no-frame'; sessionStatus?: LiveSessionStatus };

export class CameraCaptureApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = 'CameraCaptureApiError';
  }
}

async function request<T>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T> {
  const response = await aiFetch(path, init);
  const text = await response.text();
  let body: unknown = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { detail: text }; }
  if (!response.ok) {
    const detail = body as { detail?: string; title?: string; message?: string };
    throw new CameraCaptureApiError(
      detail?.detail || detail?.title || detail?.message || `Request failed (${response.status})`,
      response.status,
    );
  }
  return (body && typeof body === 'object' && 'data' in body ? (body as { data: T }).data : (body as T));
}

const project = (key: string) => `/projects/${encodeURIComponent(key)}`;
const camera = (projectKey: string, cameraId: string) => `${project(projectKey)}/cameras/${encodeURIComponent(cameraId)}`;

export const cameraCaptureApi = {
  // ── One-shot capture (snapshot preview / dataset capture) ──────────────
  createCaptureRequest: (projectKey: string, cameraId: string, body: { kind: 'snapshot' | 'dataset_capture'; dataset_id?: string }) =>
    request<{ id: string; status: string }>(`${camera(projectKey, cameraId)}/capture-requests`, { method: 'POST', body }),
  getCaptureRequest: (projectKey: string, id: string) =>
    request<CaptureStatus>(`${project(projectKey)}/capture-requests/${encodeURIComponent(id)}`),

  // ── Live preview (plan.md §7.1) ─────────────────────────────────────────
  createLiveSession: (projectKey: string, cameraId: string, options: LivePreviewOptions = {}) => {
    const params = new URLSearchParams({ mode: options.mode || 'raw' });
    if (options.deploymentId) params.set('deployment_id', options.deploymentId);
    return request<LiveSessionAccepted>(`${camera(projectKey, cameraId)}/live-sessions?${params}`, { method: 'POST' });
  },
  getLiveSession: (projectKey: string, id: string) =>
    request<LiveSessionState>(`${project(projectKey)}/live-sessions/${encodeURIComponent(id)}`),
  stopLiveSession: (projectKey: string, id: string) =>
    request<void>(`${project(projectKey)}/live-sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  getLiveSignals: (projectKey: string, id: string, after: number, signal?: AbortSignal) =>
    request<LiveSignalsResult>(`${project(projectKey)}/live-sessions/${encodeURIComponent(id)}/signals?after=${after}`, { signal }),
  postLiveSignal: (projectKey: string, id: string, signal: LiveSignal) =>
    request<{ accepted: boolean }>(`${project(projectKey)}/live-sessions/${encodeURIComponent(id)}/signals`, { method: 'POST', body: signal }),

  // The frame endpoint returns raw `image/jpeg` (or 204 with no body) with a
  // custom `X-Frame-Sequence` header — not the `{data: ...}` JSON envelope,
  // so it can't go through `request`. Long-polls server-side for up to
  // ~15s; pass `signal` so callers can abort on unmount/camera-change
  // without waiting out an in-flight poll.
  getLiveFrame: async (
    projectKey: string,
    id: string,
    afterSequence: number,
    signal?: AbortSignal,
  ): Promise<LiveFrameResult> => {
    const response = await aiFetch(
      `${project(projectKey)}/live-sessions/${encodeURIComponent(id)}/frame?after=${afterSequence}`,
      { signal },
    );
    if (response.status === 204) {
      const sessionStatus = response.headers.get('X-Session-Status') as LiveSessionStatus | null;
      return { kind: 'no-frame', sessionStatus: sessionStatus ?? undefined };
    }
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      let detail = `Request failed (${response.status})`;
      try {
        const parsed = text ? JSON.parse(text) : null;
        detail = parsed?.detail || parsed?.title || parsed?.message || detail;
      } catch {
        if (text) detail = text;
      }
      throw new CameraCaptureApiError(detail, response.status);
    }
    const sequenceHeader = response.headers.get('X-Frame-Sequence');
    const sequence = sequenceHeader ? Number(sequenceHeader) : afterSequence;
    const blob = await response.blob();
    return { kind: 'frame', blob, sequence };
  },
};
