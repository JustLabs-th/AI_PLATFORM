"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Copy, Pencil, Trash2, Workflow as WorkflowIcon } from "lucide-react";
import { useWorkflows } from "@/hooks/useWorkflows";
import { CreateWorkflowDialog } from "@/components/projects/workflow/CreateWorkflowDialog";
import { DeleteWorkflowDialog } from "@/components/projects/workflow/DeleteWorkflowDialog";
import { EditEdgeDialog } from "@/components/projects/workflow/EditEdgeDialog";
import { DuplicateWorkflowDialog } from "@/components/projects/workflow/DuplicateWorkflowDialog";
import { edgeLabel } from "@/lib/workflowEdges";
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
 * Phase 14). Each row can be duplicated or deleted; the backend has no
 * rename for a workflow, so this page has none.
 */
export default function WorkflowListPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { workflows, edges, freeEdgeList, loading, error, create, duplicate, changeEdge, remove } =
    useWorkflows(projectKey);
  const [duplicateSource, setDuplicateSource] = useState<Workflow | null>(null);
  const [deleteSource, setDeleteSource] = useState<Workflow | null>(null);
  const [edgeSource, setEdgeSource] = useState<Workflow | null>(null);

  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">Workflows</h1>
        <CreateWorkflowDialog freeEdges={freeEdgeList} onCreate={create} />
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
                  <span
                    className={`hidden shrink-0 text-xs sm:inline ${wf.edge_id ? "text-base-content/60" : "text-warning"}`}
                    title={wf.edge_id ? "The Edge this workflow runs on" : "No Edge: choose one with the pencil or when you deploy"}
                  >
                    {wf.edge_id ? edgeLabel(edges.find((e) => e.id === wf.edge_id), "Edge") : "No Edge"}
                  </span>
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
                  {/* Reserves the space of the absolutely placed buttons below. */}
                  <span className="w-24 shrink-0" aria-hidden />
                </Link>
                <div className="absolute top-1/2 right-3 flex -translate-y-1/2 gap-1">
                  <button
                    type="button"
                    onClick={() => setEdgeSource(wf)}
                    className="btn btn-ghost btn-xs btn-square"
                    title="Change Edge"
                    aria-label={`Change the Edge of ${wf.name}`}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDuplicateSource(wf)}
                    className="btn btn-ghost btn-xs btn-square"
                    title="Duplicate for another Edge"
                    aria-label={`Duplicate ${wf.name}`}
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteSource(wf)}
                    className="btn btn-ghost btn-xs btn-square text-error"
                    title="Delete workflow"
                    aria-label={`Delete ${wf.name}`}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <DuplicateWorkflowDialog
        source={duplicateSource}
        freeEdges={freeEdgeList}
        onClose={() => setDuplicateSource(null)}
        onDuplicate={duplicate}
      />
      <EditEdgeDialog
        source={edgeSource}
        edges={edges}
        freeEdges={freeEdgeList}
        onClose={() => setEdgeSource(null)}
        onSave={changeEdge}
      />
      <DeleteWorkflowDialog
        source={deleteSource}
        onClose={() => setDeleteSource(null)}
        onDelete={remove}
      />
    </main>
  );
}
