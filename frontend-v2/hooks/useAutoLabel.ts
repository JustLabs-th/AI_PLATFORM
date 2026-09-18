"use client";

import { useCallback } from "react";
import { createAutoLabelJob } from "@/lib/jobsApi";
import { useJobProgress } from "@/hooks/useJobProgress";

/**
 * Runs one auto-label pass (a `predict` job with `save_annotations: true`)
 * and polls it to completion — thin wrapper over `useJobProgress`.
 * `onComplete` fires on `completed` so the caller can refetch images.
 */
export function useAutoLabel(projectKey: string, datasetId: string, onComplete: () => void) {
  const { running, done, progress, message, error, run, reset } = useJobProgress(onComplete);

  const start = useCallback(
    (modelVersionId: string, confidence?: number) =>
      run(() => createAutoLabelJob(projectKey, { datasetId, modelVersionId, confidence })),
    [run, projectKey, datasetId]
  );

  return { running, done, progress, message, error, start, reset };
}
