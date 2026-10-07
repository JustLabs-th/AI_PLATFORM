"use client";

import { aiFetch } from "@/lib/aiAuth";
import { getJobMetrics } from "@/lib/jobsApi";
import { decodeMetrics } from "@/lib/metrics";

export { decodeMetrics, formatMetricValue } from "@/lib/metrics";

/**
 * A project's model versions — every row is a usable set of weights, either
 * trained by a completed job or brought in via `models/import` / use-pretrained
 * (`is_pretrained`). `GET /v1/projects/{key}/models` (no limit/offset — returns
 * all, newest first).
 */
export interface ModelVersion {
  id: string;
  project_id: string;
  version_num: number;
  is_pretrained: boolean;
  job_id?: string;
  name?: string;
  task_type?: string;
  metrics?: unknown; // JSON object, or a base64/plain JSON string — use decodeMetrics
  output_metadata?: Record<string, unknown>;
  created_at: string;
}

export async function listModelVersions(projectKey: string): Promise<ModelVersion[]> {
  const res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/models`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to load model versions");
  const list = Array.isArray(body?.data) ? (body.data as ModelVersion[]) : [];
  // `models.metrics` can still be empty right after training (the row is
  // written before final metrics land) — backfill from the job's own metric
  // history, same as v1's ModelVersionsTab.fetchVersions.
  return Promise.all(
    list.map(async (version) => {
      if (decodeMetrics(version.metrics) || !version.job_id) return version;
      try {
        const history = await getJobMetrics(version.job_id);
        const latest = [...history]
          .filter((entry) => decodeMetrics(entry.metrics))
          .sort((a, b) => Number(b.epoch || 0) - Number(a.epoch || 0))[0];
        return latest ? { ...version, metrics: latest.metrics } : version;
      } catch {
        return version;
      }
    })
  );
}

export interface ImportModelInput {
  file: File;
  name: string;
  taskType: "detect" | "pose";
  classNames: string[];
}

/**
 * `POST /v1/projects/{key}/models/import` (multipart) — upload a ready `.pt`
 * straight into the registry as a pretrained version, no training job.
 * `output_metadata.class_names` is required by the backend validator.
 */
export async function importModel(projectKey: string, input: ImportModelInput): Promise<void> {
  const form = new FormData();
  form.append("model", input.file, input.file.name);
  if (input.name.trim()) form.append("name", input.name.trim());
  form.append("task_type", input.taskType);
  form.append(
    "output_metadata",
    JSON.stringify(
      input.taskType === "pose"
        ? {
            keypoint_count: 17,
            keypoint_format: "coco17",
            class_names: input.classNames.length ? input.classNames : ["person"],
          }
        : { class_names: input.classNames }
    )
  );
  const res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/models/import`, {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.detail || body?.title || body?.error || "Import failed");
  }
}

export function modelVersionLabel(m: ModelVersion): string {
  const base = m.name?.trim() || `v${m.version_num}`;
  return m.is_pretrained ? `${base} · pretrained` : base;
}

