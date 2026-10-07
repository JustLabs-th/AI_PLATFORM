"use client";

import { useCallback, useState } from "react";
import { useParams } from "next/navigation";
import { useModelVersions } from "@/hooks/useModelVersions";
import { useTrainingJobs } from "@/hooks/useTrainingJobs";
import { ModelVersionCard } from "@/components/projects/models/ModelVersionCard";
import { ImportModelDialog } from "@/components/projects/models/ImportModelDialog";
import { StartTrainingDialog } from "@/components/projects/models/StartTrainingDialog";
import { TrainingJobsList } from "@/components/projects/models/TrainingJobsList";

const PAGE_SIZE = 12; // GET /models returns everything, no server paging

/**
 * Model Versions — the project's trained + imported weights, plus a way to
 * kick off a new training run and a recent-jobs list whose rows expand into a
 * per-epoch learning curve. Live training logs / version detail /
 * promote-archive are deferred (see plan.md Phase 14).
 */
export default function ModelVersionsPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { versions, loading, error, refresh, runImport } = useModelVersions(projectKey);
  const { jobs, refresh: refreshJobs } = useTrainingJobs(projectKey);
  const [page, setPage] = useState(1);

  const afterRun = useCallback(() => {
    void refresh();
    void refreshJobs();
  }, [refresh, refreshJobs]);

  const pageCount = Math.max(1, Math.ceil(versions.length / PAGE_SIZE));
  const shown = versions.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <main className="flex flex-1 flex-col gap-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">Model Versions</h1>
        <div className="flex gap-2">
          <ImportModelDialog onImport={runImport} />
          <StartTrainingDialog projectKey={projectKey} onComplete={afterRun} />
        </div>
      </div>

      {error && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <span className="loading loading-spinner loading-lg text-primary" />
        </div>
      ) : versions.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-box border border-dashed border-base-300 p-12 text-center text-base-content/50">
          <p className="text-sm">No model versions yet.</p>
          <p className="text-xs">Start a training run, or import a ready .pt file.</p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {shown.map((v) => (
              <ModelVersionCard key={v.id} version={v} />
            ))}
          </div>
          {pageCount > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page === 1}
                className="btn btn-ghost btn-sm"
              >
                Prev
              </button>
              <span className="font-mono text-xs text-base-content/50">
                {page} / {pageCount}
              </span>
              <button
                type="button"
                onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
                disabled={page === pageCount}
                className="btn btn-ghost btn-sm"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}

      <div>
        <h2 className="mb-2 text-sm font-semibold">Training runs</h2>
        <TrainingJobsList jobs={jobs} />
      </div>
    </main>
  );
}
