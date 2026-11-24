"use client";

import { aiFetch } from "@/lib/aiAuth";

export type JobStatus = "queued" | "running" | "completed" | "failed" | "cancelled" | "timeout";

/** Subset of ai-service's TrainingJob the UI needs to drive a progress bar. */
export interface Job {
  id: string;
  job_type: string;
  status: JobStatus;
  progress: number;
  progress_msg?: string;
  error?: string;
  dataset_id?: string;
  created_at?: string;
}

export type ModelSize = "n" | "s" | "m" | "l" | "x";

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.detail || body?.title || fallback;
}

/**
 * Start an auto-label pass: a `predict` job over `datasetId` with
 * `save_annotations: true`, so the model's detections are written into the
 * dataset as real (`source: "ai_assist"`) annotations — only for `imageIds` when given. Returns the job id;
 * poll `getJob` for progress. `POST /v1/projects/{key}/jobs`.
 */
export async function createAutoLabelJob(
  projectKey: string,
  input: { datasetId: string; modelVersionId: string; confidence?: number; imageIds?: string[] }
): Promise<Job> {
  const res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/jobs`, {
    method: "POST",
    body: {
      job_type: "predict",
      dataset_id: input.datasetId,
      model_version_id: input.modelVersionId,
      ...(input.confidence != null ? { confidence: input.confidence } : {}),
      save_annotations: true,
      // Limits the pass to these images (at most 500); omitted = every image in the dataset.
      ...(input.imageIds && input.imageIds.length > 0 ? { image_ids: input.imageIds } : {}),
    },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(await readError(res, "Failed to start auto-label"));
  const job = body?.data as Job | undefined;
  if (!job?.id) throw new Error("Auto-label job did not return an id");
  return job;
}

/** `GET /v1/jobs/{id}` — job id alone is globally unique, not project-scoped. */
export async function getJob(jobId: string): Promise<Job> {
  const res = await aiFetch(`/jobs/${encodeURIComponent(jobId)}`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(await readError(res, "Failed to read job status"));
  return body.data as Job;
}

/** Queue a detection training run. `POST /v1/projects/{key}/jobs`. */
export async function createTrainingJob(
  projectKey: string,
  input: { datasetId: string; epochs: number; modelSize: ModelSize }
): Promise<Job> {
  const res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/jobs`, {
    method: "POST",
    body: {
      job_type: "train_detect",
      dataset_id: input.datasetId,
      epochs: input.epochs,
      model_size: input.modelSize,
    },
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(await readError(res, "Failed to start training"));
  const job = body?.data as Job | undefined;
  if (!job?.id) throw new Error("Training job did not return an id");
  return job;
}

/** `GET /v1/projects/{key}/jobs` — every job for the project, newest first. */
export async function listJobs(projectKey: string): Promise<Job[]> {
  const res = await aiFetch(`/projects/${encodeURIComponent(projectKey)}/jobs`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(await readError(res, "Failed to load jobs"));
  return Array.isArray(body?.data) ? (body.data as Job[]) : [];
}

/** One recorded epoch of a training job's metric history. */
export interface JobMetricEntry {
  epoch?: number;
  metrics?: unknown;
}

/**
 * `GET /v1/jobs/{id}/metrics` — per-epoch metric history for a training job.
 * Used to backfill a model version's metrics when `models.metrics` itself is
 * empty (the row is written before the final metrics land) — see
 * `modelsApi.ts`'s `listModelVersions`, ported from `ModelVersionsTab`'s
 * `fetchVersions` in v1.
 */
export async function getJobMetrics(jobId: string): Promise<JobMetricEntry[]> {
  const res = await aiFetch(`/jobs/${encodeURIComponent(jobId)}/metrics`);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(await readError(res, "Failed to load job metrics"));
  return Array.isArray(body?.data) ? (body.data as JobMetricEntry[]) : [];
}
