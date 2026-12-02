"use client";

import { useState, type FormEvent } from "react";
import { Dialog } from "@/components/ui/Dialog";
import type { ProjectEdge } from "@/lib/projectEdgesApi";
import { edgeCameraNodeCount, edgeLabel } from "@/lib/workflowEdges";
import type { Workflow } from "@/lib/workflowApi";

interface EditEdgeDialogProps {
  /** The workflow whose Edge is being changed; null keeps the dialog closed. */
  source: Workflow | null;
  /** The project's Edges, to name the current one. */
  edges: ProjectEdge[];
  /** Edges no workflow holds yet. */
  freeEdges: ProjectEdge[];
  onClose: () => void;
  onSave: (workflowKey: string, edgeId: string | null) => Promise<void>;
}

const NONE = "__none__";

/** Move a workflow to another free Edge, or leave it without one (which frees its Edge). */
export function EditEdgeDialog({ source, edges, freeEdges, onClose, onSave }: EditEdgeDialogProps) {
  return (
    <Dialog open={source !== null} onClose={onClose} title="Change Edge">
      {source && (
        <EditEdgeForm key={source.id} source={source} edges={edges} freeEdges={freeEdges} onClose={onClose} onSave={onSave} />
      )}
    </Dialog>
  );
}

function EditEdgeForm({
  source,
  edges,
  freeEdges,
  onClose,
  onSave,
}: Omit<EditEdgeDialogProps, "source"> & { source: Workflow }) {
  const current = edges.find((e) => e.id === source.edge_id);
  const [choice, setChoice] = useState(source.edge_id ?? NONE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cameras = edgeCameraNodeCount(source.draft_json);
  const unchanged = choice === (source.edge_id ?? NONE);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (unchanged || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(source.workflow_key, choice === NONE ? null : choice);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change the Edge.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      <p className="text-sm">
        <span className="font-semibold">{source.name}</span> runs on{" "}
        <span className="font-semibold">{source.edge_id ? edgeLabel(current, "an Edge") : "no Edge"}</span>.
      </p>
      {error && (
        <div role="alert" className="alert alert-error py-2 text-sm">
          <span>{error}</span>
        </div>
      )}
      <label className="flex flex-col items-start gap-1.5">
        <span className="text-sm text-base-content/80">Edge</span>
        <select value={choice} onChange={(e) => setChoice(e.target.value)} className="select w-full">
          {source.edge_id && (
            <option value={source.edge_id}>{edgeLabel(current, "Current Edge")} (current)</option>
          )}
          {freeEdges.map((edge) => (
            <option key={edge.id} value={edge.id}>
              {edgeLabel(edge)} · {edge.status || "offline"}
            </option>
          ))}
          <option value={NONE}>No Edge (frees the current one)</option>
        </select>
      </label>
      {!unchanged && cameras > 0 && (
        <p role="alert" className="rounded-box border border-warning/40 bg-warning/10 p-3 text-xs">
          {cameras} Camera node{cameras === 1 ? "" : "s"} will lose the chosen camera and the zones, which belong to
          the old Edge. Everything else in the workflow stays.
        </p>
      )}
      <p className="text-xs text-base-content/50">
        Not possible while the workflow still has a deployment on its Edge: remove the deployment first. A workflow
        with no Edge cannot be deployed.
      </p>
      <div className="modal-action mt-2">
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
          Cancel
        </button>
        <button type="submit" disabled={saving || unchanged} className="btn btn-primary btn-sm">
          {saving && <span className="loading loading-spinner loading-xs" />}
          Save
        </button>
      </div>
    </form>
  );
}
