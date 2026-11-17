import { aiFetch } from "@/lib/aiAuth";

export interface EdgeRelease {
  id: string;
  version: string;
  runtime_fingerprint: string;
  architecture: string;
  key_id: string;
  sha256: string;
  size_bytes: number;
  created_at: string;
}
export interface EdgeUpdateJob {
  id: string;
  version: string;
  trigger: "manual" | "auto_idle";
  state: string;
  error_code: string;
  created_at: string;
  updated_at: string;
}
export interface EdgeUpdateOverview {
  enabled: boolean;
  ready: boolean;
  policy: "manual" | "auto_idle";
  running_version: string;
  device?: { runtime_fingerprint: string; architecture: string; key_id: string; guard_ready: boolean };
  jobs: EdgeUpdateJob[];
}

async function request<T>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T> {
  const response = await aiFetch(path, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || body.title || body.error || "Edge update request failed");
  return body.data as T;
}

const edge = (key: string) => `/admin/edges/${encodeURIComponent(key)}`;
export const edgeUpdatesApi = {
  releases: (signal?: AbortSignal) => request<EdgeRelease[]>("/admin/edge-releases", { signal }),
  overview: (key: string, signal?: AbortSignal) => request<EdgeUpdateOverview>(`${edge(key)}/updates`, { signal }),
  policy: (key: string, mode: "manual" | "auto_idle") =>
    request<EdgeUpdateOverview>(`${edge(key)}/update-policy`, { method: "PUT", body: { mode } }),
  update: (key: string, releaseId: string, allowDowngrade: boolean) =>
    request<EdgeUpdateJob>(`${edge(key)}/updates`, {
      method: "POST", body: { release_id: releaseId, allow_downgrade: allowDowngrade },
    }),
  publish: (bundle: File, signature: string) => {
    const body = new FormData();
    body.append("bundle", bundle);
    body.append("signature", signature);
    return request<EdgeRelease>("/admin/edge-releases", { method: "POST", body });
  },
};

export function isUpdateActive(job: EdgeUpdateJob): boolean {
  return !["succeeded", "failed", "rolled_back"].includes(job.state);
}

export function compareEdgeVersions(a: string, b: string): number {
  if (!/^\d+\.\d+\.\d+$/.test(a) || !/^\d+\.\d+\.\d+$/.test(b)) return 0;
  const left = a.split(".").map(Number), right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
}
