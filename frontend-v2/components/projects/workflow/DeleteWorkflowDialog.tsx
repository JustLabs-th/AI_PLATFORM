"use client";

import { useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import type { Workflow } from "@/lib/workflowApi";

interface DeleteWorkflowDialogProps {
  /** The workflow to delete; null keeps the dialog closed. */
  source: Workflow | null;
  onClose: () => void;
  onDelete: (workflowKey: string) => Promise<"deleted" | "archived">;
}

/** Confirm, then delete. Mounted per source so the error state resets for each workflow. */
export function DeleteWorkflowDialog({ source, onClose, onDelete }: DeleteWorkflowDialogProps) {
  return (
    <Dialog open={source !== null} onClose={onClose} title="Delete workflow">
      {source && <DeleteForm key={source.id} source={source} onClose={onClose} onDelete={onDelete} />}
    </Dialog>
  );
}

function DeleteForm({
  source,
  onClose,
  onDelete,
}: {
  source: Workflow;
  onClose: () => void;
  onDelete: DeleteWorkflowDialogProps["onDelete"];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(source.workflow_key);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete workflow.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <div role="alert" className="alert alert-error py-2 text-sm">
          <span>{error}</span>
        </div>
      )}
      <p className="text-sm">
        Delete <span className="font-semibold">{source.name}</span>? A workflow that was never
        deployed is removed for good. If it was deployed before, it is hidden from this list and its
        versions and Events are kept. A workflow that is still deployed on an Edge cannot be
        deleted: remove the deployment first.
      </p>
      <div className="modal-action mt-2">
        <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
          Cancel
        </button>
        <button type="button" onClick={confirm} disabled={busy} className="btn btn-error btn-sm">
          {busy && <span className="loading loading-spinner loading-xs" />}
          Delete
        </button>
      </div>
    </div>
  );
}
