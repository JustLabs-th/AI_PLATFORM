"use client";

import { useCallback, useEffect, useState } from "react";
import { getJobMetrics } from "@/lib/jobsApi";
import { toLearningCurve, type CurvePoint } from "@/lib/metrics";

const LIVE_POLL_MS = 5000;

/**
 * Per-epoch learning curve for one training job. Polls while `isLive` (the job
 * is queued/running) so the chart grows epoch by epoch; one fetch otherwise.
 */
export function useJobMetrics(jobId: string, isLive: boolean) {
  const [points, setPoints] = useState<CurvePoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const entries = await getJobMetrics(jobId);
      setPoints(toLearningCurve(entries));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load training metrics.");
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  useEffect(() => {
    Promise.resolve().then(() => void refresh());
    if (!isLive) return;
    const timer = setInterval(() => void refresh(), LIVE_POLL_MS);
    return () => clearInterval(timer);
  }, [refresh, isLive]);

  return { points, loading, error, refresh };
}
