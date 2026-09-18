"use client";

import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import type { PackageSettings } from "@/lib/pythonPackagesApi";

interface PackageSettingsDialogProps {
  open: boolean;
  settings: PackageSettings;
  busy: boolean;
  onClose: () => void;
  onSave: (input: PackageSettings) => Promise<void>;
}

export function PackageSettingsDialog({ open, settings, busy, onClose, onSave }: PackageSettingsDialogProps) {
  const [form, setForm] = useState(settings);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    Promise.resolve().then(() => {
      setForm(settings);
      setError(null);
    });
  }, [open, settings]);

  const submit = async () => {
    if (form.max_packages_per_workflow < 1) return;
    setError(null);
    try {
      await onSave(form);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update package settings.");
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Package Settings"
      actions={
        <>
          <button type="button" onClick={onClose} disabled={busy} className="btn btn-ghost btn-sm">
            Cancel
          </button>
          <button type="button" onClick={() => void submit()} disabled={busy} className="btn btn-primary btn-sm">
            {busy && <span className="loading loading-spinner loading-xs" />}
            Save settings
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="input w-full">
          <span className="label">Maximum packages per workflow</span>
          <input
            type="number"
            min={1}
            value={form.max_packages_per_workflow}
            onChange={(e) =>
              setForm((v) => ({ ...v, max_packages_per_workflow: Math.max(1, Number(e.target.value) || 1) }))
            }
          />
        </label>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.allow_unlisted}
            onChange={(e) => setForm((v) => ({ ...v, allow_unlisted: e.target.checked }))}
            className="toggle toggle-primary toggle-sm"
          />
          Allow packages not listed in the registry
        </label>

        {form.allow_unlisted && (
          <div role="alert" className="alert alert-warning">
            <TriangleAlert size={16} />
            <span className="text-sm">
              Workflow authors will be able to request packages that have not been reviewed by an
              administrator.
            </span>
          </div>
        )}

        {error && <p className="text-sm text-error">{error}</p>}
      </div>
    </Dialog>
  );
}
