"use client";

import { useEffect, useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import type { PackageInput, PythonPackage } from "@/lib/pythonPackagesApi";

interface PackageDialogProps {
  /** null when adding a new package. */
  item: PythonPackage | null;
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onSave: (input: PackageInput & { name: string; editing: boolean }) => Promise<void>;
}

const emptyForm = (): PackageInput & { name: string } => ({
  name: "",
  display_name: "",
  description: "",
  version_constraint: "",
  allowed: true,
});

export function PackageDialog({ item, open, busy, onClose, onSave }: PackageDialogProps) {
  const [form, setForm] = useState(emptyForm());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    Promise.resolve().then(() => {
      setForm(
        item
          ? {
              name: item.name,
              display_name: item.display_name,
              description: item.description,
              version_constraint: item.version_constraint || "",
              allowed: item.allowed,
            }
          : emptyForm()
      );
      setError(null);
    });
  }, [open, item]);

  const submit = async () => {
    if (!form.name.trim()) return;
    setError(null);
    try {
      await onSave({ ...form, name: form.name.trim(), editing: !!item });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save package.");
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={item ? "Edit package" : "Add package"}
      actions={
        <>
          <button type="button" onClick={onClose} disabled={busy} className="btn btn-ghost btn-sm">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || !form.name.trim()}
            className="btn btn-primary btn-sm"
          >
            {busy && <span className="loading loading-spinner loading-xs" />}
            Save
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="input w-full">
          <span className="label">Package name</span>
          <input
            type="text"
            required
            disabled={!!item}
            value={form.name}
            onChange={(e) => setForm((v) => ({ ...v, name: e.target.value }))}
            className="font-mono"
          />
        </label>
        <p className="-mt-2 text-xs text-base-content/50">
          Canonical PyPI name, for example opencv-python-headless.
        </p>

        <label className="input w-full">
          <span className="label">Display name</span>
          <input
            type="text"
            value={form.display_name}
            onChange={(e) => setForm((v) => ({ ...v, display_name: e.target.value }))}
          />
        </label>

        <label className="input w-full">
          <span className="label">Version constraint</span>
          <input
            type="text"
            placeholder=">=4.8,<5"
            value={form.version_constraint}
            onChange={(e) => setForm((v) => ({ ...v, version_constraint: e.target.value }))}
            className="font-mono"
          />
        </label>
        <p className="-mt-2 text-xs text-base-content/50">Examples: ==2.4.1, &gt;=2.4,&lt;3, ~=2.4.1</p>

        <fieldset className="fieldset">
          <legend className="fieldset-legend">Description</legend>
          <textarea
            rows={3}
            value={form.description}
            onChange={(e) => setForm((v) => ({ ...v, description: e.target.value }))}
            className="textarea w-full"
          />
        </fieldset>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={form.allowed}
            onChange={(e) => setForm((v) => ({ ...v, allowed: e.target.checked }))}
            className="toggle toggle-primary toggle-sm"
          />
          Allow workflows to use this package
        </label>

        {error && <p className="text-sm text-error">{error}</p>}
      </div>
    </Dialog>
  );
}
