"use client";

import { useState, type FormEvent } from "react";
import { Dialog } from "@/components/ui/Dialog";
import { EdgePicker } from "@/components/projects/workflow/EdgePicker";
import type { ProjectEdge } from "@/lib/projectEdgesApi";
import type { Workflow } from "@/lib/workflowApi";

interface DuplicateWorkflowDialogProps {
  /** The workflow being copied; null keeps the dialog closed. */
  source: Workflow | null;
  /** Edges no workflow holds yet (one Edge, one workflow). */
  freeEdges: ProjectEdge[];
  onClose: () => void;
  onDuplicate: (
    sourceKey: string,
    input: { name: string; description: string; edgeId: string }
  ) => Promise<Workflow>;
}

/** Name the copy, then create it. Mounted per source, so the form resets for each workflow. */
export function DuplicateWorkflowDialog({
  source,
  freeEdges,
  onClose,
  onDuplicate,
}: DuplicateWorkflowDialogProps) {
  return (
    <Dialog
      open={source !== null}
      onClose={onClose}
      title="Duplicate workflow"
      description="Copies the draft onto a free Edge. Zones and the camera are cleared, so choose a camera of that Edge and draw its zones again."
    >
      {source && (
        <DuplicateForm
          key={source.id}
          source={source}
          freeEdges={freeEdges}
          onClose={onClose}
          onDuplicate={onDuplicate}
        />
      )}
    </Dialog>
  );
}

function DuplicateForm({
  source,
  freeEdges,
  onClose,
  onDuplicate,
}: {
  source: Workflow;
  freeEdges: ProjectEdge[];
  onClose: () => void;
  onDuplicate: DuplicateWorkflowDialogProps["onDuplicate"];
}) {
  const [name, setName] = useState(`${source.name} (copy)`);
  const [edgeId, setEdgeId] = useState(freeEdges.length === 1 ? freeEdges[0].id : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !edgeId || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onDuplicate(source.workflow_key, { name, description: source.description ?? "", edgeId });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to duplicate workflow.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="flex flex-col gap-4" onSubmit={submit}>
      {error && (
        <div role="alert" className="alert alert-error py-2 text-sm">
          <span>{error}</span>
        </div>
      )}
      <label className="flex flex-col items-start gap-1.5">
        <span className="text-sm text-base-content/80">Name of the copy</span>
        <input
          type="text"
          required
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="input w-full"
        />
      </label>
      <EdgePicker edges={freeEdges} value={edgeId} onChange={setEdgeId} />
      <div className="modal-action mt-2">
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
          Cancel
        </button>
        <button
          type="submit"
          disabled={saving || freeEdges.length === 0}
          className="btn btn-primary btn-sm"
        >
          {saving && <span className="loading loading-spinner loading-xs" />}
          Duplicate
        </button>
      </div>
    </form>
  );
}
