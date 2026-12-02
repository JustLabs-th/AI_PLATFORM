"use client";

import { useRef, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { EdgePicker } from "@/components/projects/workflow/EdgePicker";
import type { ProjectEdge } from "@/lib/projectEdgesApi";
import type { Workflow } from "@/lib/workflowApi";

interface CreateWorkflowDialogProps {
  /** Edges no workflow holds yet (one Edge, one workflow). */
  freeEdges: ProjectEdge[];
  onCreate: (input: { name: string; description: string; edgeId: string }) => Promise<Workflow>;
}

/** Same native-<dialog> pattern as CreateDatasetDialog. */
export function CreateWorkflowDialog({ freeEdges, onCreate }: CreateWorkflowDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [edgeId, setEdgeId] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    setName("");
    setDescription("");
    // With exactly one free Edge there is nothing to choose.
    setEdgeId(freeEdges.length === 1 ? freeEdges[0].id : "");
    setError(null);
    dialogRef.current?.showModal();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !edgeId || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onCreate({ name, description, edgeId });
      dialogRef.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create workflow.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button type="button" onClick={open} className="btn btn-primary btn-sm">
        <Plus size={14} /> New workflow
      </button>

      <dialog ref={dialogRef} className="modal">
        <div className="modal-box">
          <h3 className="text-base font-semibold">New workflow</h3>
          <p className="mt-1 text-sm text-base-content/60">
            An empty draft on one Edge — build the graph in the editor.
          </p>

          <form className="mt-5 flex flex-col gap-4" onSubmit={submit}>
            {error && (
              <div role="alert" className="alert alert-error py-2 text-sm">
                <span>{error}</span>
              </div>
            )}

            <label className="flex flex-col items-start gap-1.5">
              <span className="text-sm text-base-content/80">Name</span>
              <input
                type="text"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Line 3 — defect inspection"
                className="input w-full"
              />
            </label>

            <EdgePicker edges={freeEdges} value={edgeId} onChange={setEdgeId} />

            <label className="flex flex-col items-start gap-1.5">
              <span className="text-sm text-base-content/80">Description</span>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Optional"
                className="textarea w-full"
              />
            </label>

            <div className="modal-action mt-2">
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                className="btn btn-ghost btn-sm"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || freeEdges.length === 0}
                className="btn btn-primary btn-sm"
              >
                {saving && <span className="loading loading-spinner loading-xs" />}
                Create
              </button>
            </div>
          </form>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button aria-label="Close">close</button>
        </form>
      </dialog>
    </>
  );
}
