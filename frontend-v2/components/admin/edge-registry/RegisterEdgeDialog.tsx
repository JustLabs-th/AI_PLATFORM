"use client";

import { useState } from "react";
import { Dialog } from "@/components/ui/Dialog";
import type { RegisterEdgeInput } from "@/lib/edgeRegistryApi";

interface ProjectOption {
  project_key: string;
  name: string;
}

const toKey = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const EMPTY_FORM: RegisterEdgeInput = {
  name: "",
  edge_key: "",
  edge_model: "",
  serial_number: "",
  device_type: "computer_runtime",
  project_key: "",
};

interface RegisterEdgeDialogProps {
  projects: ProjectOption[];
  busy: boolean;
  onRegister: (input: RegisterEdgeInput) => Promise<string>;
  onRegistered: (token: string) => void;
}

/** Trigger button + form for registering new Edge hardware. */
export function RegisterEdgeDialog({ projects, busy, onRegister, onRegistered }: RegisterEdgeDialogProps) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<RegisterEdgeInput>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);

  const openDialog = () => {
    setForm(EMPTY_FORM);
    setError(null);
    setOpen(true);
  };

  const valid = form.name.trim() && form.edge_key.trim() && form.edge_model.trim() && form.serial_number.trim();

  const submit = async () => {
    if (!valid) return;
    setError(null);
    try {
      const token = await onRegister({ ...form, project_key: form.project_key || undefined });
      setOpen(false);
      onRegistered(token);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to register Edge.");
    }
  };

  return (
    <>
      <button type="button" onClick={openDialog} className="btn btn-primary btn-sm">
        Register Edge
      </button>

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Register Edge Hardware"
        actions={
          <>
            <button type="button" onClick={() => setOpen(false)} className="btn btn-ghost btn-sm">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!valid || busy}
              className="btn btn-primary btn-sm"
            >
              {busy && <span className="loading loading-spinner loading-xs" />}
              Register
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <label className="input w-full">
            <span className="label">Edge name</span>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((v) => ({ ...v, name: e.target.value, edge_key: toKey(e.target.value) }))}
              placeholder="Edge name"
            />
          </label>

          <label className="input w-full">
            <span className="label">Edge key</span>
            <input
              type="text"
              required
              value={form.edge_key}
              onChange={(e) => setForm((v) => ({ ...v, edge_key: toKey(e.target.value) }))}
              className="font-mono"
              placeholder="edge-key"
            />
          </label>
          <p className="-mt-2 text-xs text-base-content/50">Stable identifier used by the Edge Agent.</p>

          <label className="input w-full">
            <span className="label">Edge model</span>
            <input
              type="text"
              required
              value={form.edge_model}
              onChange={(e) => setForm((v) => ({ ...v, edge_model: e.target.value }))}
              placeholder="e.g. NVIDIA Jetson Orin Nano"
            />
          </label>

          <label className="input w-full">
            <span className="label">Serial number</span>
            <input
              type="text"
              required
              value={form.serial_number}
              onChange={(e) => setForm((v) => ({ ...v, serial_number: e.target.value.trim() }))}
              className="font-mono"
              placeholder="Serial number"
            />
          </label>
          <p className="-mt-2 text-xs text-base-content/50">Must be unique across active registry records.</p>

          <fieldset className="fieldset">
            <legend className="fieldset-legend">Device type</legend>
            <select
              value={form.device_type}
              onChange={(e) => setForm((v) => ({ ...v, device_type: e.target.value }))}
              className="select w-full"
            >
              <option value="computer_runtime">Computer Runtime</option>
              <option value="mobile">Mobile</option>
            </select>
          </fieldset>

          <fieldset className="fieldset">
            <legend className="fieldset-legend">Initial project (optional)</legend>
            <select
              value={form.project_key}
              onChange={(e) => setForm((v) => ({ ...v, project_key: e.target.value }))}
              className="select w-full"
            >
              <option value="">Leave unassigned</option>
              {projects.map((project) => (
                <option key={project.project_key} value={project.project_key}>
                  {project.name}
                </option>
              ))}
            </select>
          </fieldset>

          {error && <p className="text-sm text-error">{error}</p>}
        </div>
      </Dialog>
    </>
  );
}
