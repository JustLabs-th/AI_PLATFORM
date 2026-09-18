"use client";

import { useCallback, useEffect, useState } from "react";
import { listJobs, type Job } from "@/lib/jobsApi";

/** Recent training jobs (`job_type` starts with `train`), newest first. */
export function useTrainingJobs(projectKey: string) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const all = await listJobs(projectKey);
      setJobs(all.filter((j) => j.job_type.startsWith("train")));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load training jobs.");
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    Promise.resolve().then(() => void refresh());
  }, [refresh]);

  return { jobs, loading, error, refresh };
}
