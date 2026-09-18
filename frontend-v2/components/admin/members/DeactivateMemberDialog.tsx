"use client";

import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import type { AiUser } from "@/lib/aiAuth";

interface DeactivateMemberDialogProps {
  user: AiUser | null;
  open: boolean;
  onClose: () => void;
  onDeactivate: (userId: string) => Promise<void>;
}

/**
 * Type-the-name-to-confirm dialog — deliberately higher friction than
 * useConfirmDialog's generic yes/no, since deactivating an account is a
 * one-way action that can lock a colleague out mid-shift.
 */
export function DeactivateMemberDialog({ user, open, onClose, onDeactivate }: DeactivateMemberDialogProps) {
  const [confirmName, setConfirmName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    Promise.resolve().then(() => {
      setConfirmName("");
      setError(null);
    });
  }, [open]);

  const matches = user && confirmName.trim() === user.name.trim();
  const mismatch = confirmName.length > 0 && !matches;

  const submit = async () => {
    if (!user || !matches) return;
    setSaving(true);
    setError(null);
    try {
      await onDeactivate(user.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to deactivate user.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          <TriangleAlert size={16} className="text-error" />
          Confirm Deactivation
        </span>
      }
      actions={
        <>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!matches || saving}
            className="btn btn-error btn-sm"
          >
            {saving && <span className="loading loading-spinner loading-xs" />}
            Deactivate
          </button>
        </>
      }
    >
      <div role="alert" className="alert alert-error">
        <span className="text-sm">
          This will deactivate the account — the user will no longer be able to log in. Type the
          employee&apos;s name to confirm.
        </span>
      </div>

      <p className="mt-3 text-sm text-base-content/70">
        Employee to deactivate: <strong>{user?.name}</strong>
      </p>

      <label className="input mt-2 w-full">
        <span className="label">Type name to confirm</span>
        <input
          type="text"
          value={confirmName}
          onChange={(e) => setConfirmName(e.target.value)}
          placeholder={user?.name}
          className={mismatch ? "text-error" : ""}
        />
      </label>
      {mismatch && <p className="mt-1 text-xs text-error">Name does not match.</p>}
      {error && <p className="mt-2 text-sm text-error">{error}</p>}
    </Dialog>
  );
}
