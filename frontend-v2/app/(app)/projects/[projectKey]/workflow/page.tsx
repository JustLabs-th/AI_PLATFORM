"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Copy, Workflow as WorkflowIcon } from "lucide-react";
import { useWorkflows } from "@/hooks/useWorkflows";
import { CreateWorkflowDialog } from "@/components/projects/workflow/CreateWorkflowDialog";
import { DuplicateWorkflowDialog } from "@/components/projects/workflow/DuplicateWorkflowDialog";
import { workflowNodeCount, type Workflow, type WorkflowStatus } from "@/lib/workflowApi";

const STATUS_BADGE: Record<WorkflowStatus, string> = {
  active: "badge-success",
  draft: "badge-ghost",
  archived: "badge-ghost",
};

function formatWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return iso;
  }
}

/**
 * Workflow — list/create shell. The visual editor (React Flow canvas, tool
 * nodes, Python adapters, publish/deploy) is a large separate port; a row
 * links to the editor route, which is a placeholder for now (see plan.md
 * Phase 14). The backend has no delete/rename for a workflow, so neither
 * does this page.
 */
export default function WorkflowListPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { workflows, loading, error, create, duplicate } = useWorkflows(projectKey);
  const [duplicateSource, setDuplicateSource] = useState<Workflow | null>(null);

  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">Workflows</h1>
        <CreateWorkflowDialog onCreate={create} />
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
      ) : workflows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-box border border-dashed border-base-300 p-12 text-center text-base-content/50">
          <WorkflowIcon size={32} className="text-base-content/25" />
          <p className="text-sm">No workflows yet — create one to start building.</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {workflows.map((wf) => {
            const nodes = workflowNodeCount(wf.draft_json);
            return (
              <li key={wf.id} className="group relative">
                <Link
                  href={`/projects/${projectKey}/workflow/${wf.workflow_key}`}
                  className="flex items-center gap-4 rounded-box border border-base-300 bg-base-100 px-4 py-3 transition-colors hover:border-primary/40"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-field bg-primary/10 text-primary">
                    <WorkflowIcon size={15} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{wf.name}</p>
                    <p className="truncate font-mono text-xs text-base-content/45">{wf.workflow_key}</p>
                  </div>
                  {nodes != null && (
                    <span className="hidden shrink-0 font-mono text-xs text-base-content/45 sm:inline">
                      {nodes} node{nodes === 1 ? "" : "s"}
                    </span>
                  )}
                  <span className={`badge badge-sm shrink-0 ${STATUS_BADGE[wf.status] ?? "badge-ghost"}`}>
                    {wf.status}
                  </span>
                  <span className="hidden shrink-0 text-xs text-base-content/40 sm:inline">
                    {formatWhen(wf.updated_at)}
                  </span>
                  {/* Reserves the space of the absolutely placed button below. */}
                  <span className="w-8 shrink-0" aria-hidden />
                </Link>
                <button
                  type="button"
                  onClick={() => setDuplicateSource(wf)}
                  className="btn btn-ghost btn-xs btn-square absolute top-1/2 right-3 -translate-y-1/2"
                  title="Duplicate for another Edge"
                  aria-label={`Duplicate ${wf.name}`}
                >
                  <Copy size={14} />
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <DuplicateWorkflowDialog
        source={duplicateSource}
        onClose={() => setDuplicateSource(null)}
        onDuplicate={duplicate}
      />
    </main>
  );
}
