"use client";

import { useState } from "react";
import type { Job } from "@/lib/jobsApi";
import { LearningCurveChart } from "@/components/projects/models/LearningCurveChart";

const STATUS_BADGE: Record<string, string> = {
  completed: "badge-success",
  running: "badge-info",
  queued: "badge-ghost",
  failed: "badge-error",
  cancelled: "badge-ghost",
  timeout: "badge-error",
};

function formatWhen(iso?: string): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function TrainingJobsList({ jobs }: { jobs: Job[] }) {
  const [openJobId, setOpenJobId] = useState<string | null>(null);

  if (jobs.length === 0) {
    return (
      <p className="rounded-box border border-dashed border-base-300 p-4 text-center text-xs text-base-content/40">
        No training runs yet.
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-1.5">
      {jobs.map((job) => (
        <li key={job.id} className="rounded-box border border-base-300 bg-base-100 text-sm">
          <div className="flex items-center gap-3 px-3 py-2">
            <span className={`badge badge-sm shrink-0 ${STATUS_BADGE[job.status] ?? "badge-ghost"}`}>
              {job.status}
            </span>
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-base-content/60">
              {job.job_type}
              {job.progress_msg ? ` · ${job.progress_msg}` : ""}
            </span>
            {(job.status === "running" || job.status === "queued") && (
              <span className="shrink-0 font-mono text-xs tabular-nums text-base-content/50">
                {job.progress}%
              </span>
            )}
            <span className="hidden shrink-0 text-xs text-base-content/40 sm:inline">
              {formatWhen(job.created_at)}
            </span>
            <button
              type="button"
              onClick={() => setOpenJobId((id) => (id === job.id ? null : job.id))}
              aria-expanded={openJobId === job.id}
              className="btn btn-ghost btn-xs shrink-0"
            >
              {openJobId === job.id ? "Hide curve" : "Curve"}
            </button>
          </div>
          {openJobId === job.id && (
            <div className="border-t border-base-300 px-3 py-3">
              <LearningCurveChart
                jobId={job.id}
                isLive={job.status === "running" || job.status === "queued"}
              />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
