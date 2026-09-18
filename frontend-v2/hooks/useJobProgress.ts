"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getJob, type Job } from "@/lib/jobsApi";

const POLL_MS = 2000;

type Phase = "idle" | "running" | "done" | "error";

/**
 * Create an async job and poll it to completion. `GET /v1/jobs/{id}` is
 * polled every 2s (the `/stream` WebSocket exists but polling is
 * gateway-proof and is what the backend documents for progress bars).
 * Shared by auto-label (predict) and training (train_detect) — pass the
 * `createJob` thunk to `run`. `onComplete` fires once on `completed`.
 */
export function useJobProgress(onComplete: () => void) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  const clearTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  useEffect(() => {
    return () => {
      cancelledRef.current = true;
      clearTimer();
    };
  }, []);

  const run = useCallback(
    async (createJob: () => Promise<Job>) => {
      clearTimer();
      cancelledRef.current = false;
      setPhase("running");
      setProgress(0);
      setMessage("");
      setError(null);

      let jobId: string;
      try {
        const job = await createJob();
        jobId = job.id;
      } catch (err) {
        if (cancelledRef.current) return;
        setPhase("error");
        setError(err instanceof Error ? err.message : "Failed to start the job.");
        return;
      }

      while (!cancelledRef.current) {
        await new Promise<void>((resolve) => {
          timerRef.current = setTimeout(resolve, POLL_MS);
        });
        if (cancelledRef.current) return;
        try {
          const job = await getJob(jobId);
          if (cancelledRef.current) return;
          setProgress(job.progress ?? 0);
          setMessage(job.progress_msg ?? "");
          if (job.status === "completed") {
            setPhase("done");
            setProgress(100);
            onComplete();
            return;
          }
          if (job.status === "failed" || job.status === "cancelled" || job.status === "timeout") {
            setPhase("error");
            setError(job.error || `Job ${job.status}.`);
            return;
          }
          // queued / running → keep polling
        } catch (err) {
          if (cancelledRef.current) return;
          setPhase("error");
          setError(err instanceof Error ? err.message : "Lost track of the job.");
          return;
        }
      }
    },
    [onComplete]
  );

  const reset = useCallback(() => {
    clearTimer();
    cancelledRef.current = true;
    setPhase("idle");
    setProgress(0);
    setMessage("");
    setError(null);
  }, []);

  return {
    running: phase === "running",
    done: phase === "done",
    progress,
    message,
    error,
    run,
    reset,
  };
}
