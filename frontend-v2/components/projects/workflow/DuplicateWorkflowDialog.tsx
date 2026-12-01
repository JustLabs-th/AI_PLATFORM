"use client";

import { useState, type FormEvent } from "react";
import { Dialog } from "@/components/ui/Dialog";
import type { Workflow } from "@/lib/workflowApi";

interface DuplicateWorkflowDialogProps {
  /** The workflow being copied; null keeps the dialog closed. */
  source: Workflow | null;
  onClose: () => void;
  onDuplicate: (sourceKey: string, input: { name: string; description: string }) => Promise<Workflow>;
}

/** Name the copy, then create it. Mounted per source, so the form resets for each workflow. */
export function DuplicateWorkflowDialog({ source, onClose, onDuplicate }: DuplicateWorkflowDialogProps) {
  return (
    <Dialog
      open={source !== null}
      onClose={onClose}
      title="Duplicate workflow"
      description="Copies the draft for use on another Edge. Zones and the camera binding are cleared, so choose the new camera and draw its zones again."
    >
      {source && <DuplicateForm key={source.id} source={source} onClose={onClose} onDuplicate={onDuplicate} />}
    </Dialog>
  );
}

function DuplicateForm({
  source,
  onClose,
  onDuplicate,
}: {
  source: Workflow;
  onClose: () => void;
  onDuplicate: DuplicateWorkflowDialogProps["onDuplicate"];
}) {
  const [name, setName] = useState(`${source.name} (copy)`);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onDuplicate(source.workflow_key, { name, description: source.description ?? "" });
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
      <div className="modal-action mt-2">
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
          Cancel
        </button>
        <button type="submit" disabled={saving} className="btn btn-primary btn-sm">
          {saving && <span className="loading loading-spinner loading-xs" />}
          Duplicate
        </button>
      </div>
    </form>
  );
}
