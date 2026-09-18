"use client";

import { useRef, useState, type FormEvent } from "react";
import { TASK_TYPE_OPTIONS, type Project, type ProjectTaskType } from "@/lib/projectsApi";

interface CreateProjectDialogProps {
  onCreate: (input: { name: string; description: string; taskType: ProjectTaskType }) => Promise<Project>;
}

/**
 * Uses the native <dialog> element (daisyUI's modal pattern) rather than a
 * React-state-driven overlay — showModal()/close() own open/close state, so
 * there is nothing to desync on unmount.
 */
export function CreateProjectDialog({ onCreate }: CreateProjectDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [taskType, setTaskType] = useState<ProjectTaskType>("object_detection");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = () => {
    setName("");
    setDescription("");
    setTaskType("object_detection");
    setError(null);
    dialogRef.current?.showModal();
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim() || !description.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onCreate({ name, description, taskType });
      dialogRef.current?.close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <button type="button" onClick={open} className="btn btn-primary min-h-11 font-bold">
        New Project
      </button>

      <dialog ref={dialogRef} className="modal">
        <div className="modal-box border border-base-300">
          <h3 className="text-lg font-bold">New project</h3>
          <p className="mt-1 text-sm font-medium text-base-content/70">
            Starts in <span className="font-semibold">pending</span> status until an admin approves it.
          </p>

          <form className="mt-5 flex flex-col gap-4" onSubmit={handleSubmit}>
            {error && (
              <div role="alert" className="alert alert-error text-sm font-medium">
                <span>{error}</span>
              </div>
            )}

            <label className="fieldset-label flex-col items-start gap-1.5">
              <span className="text-[15px] font-semibold text-base-content">Name</span>
              <input
                type="text"
                required
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Line 3 Defect Detection"
                className="input h-12 w-full text-base focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
              />
            </label>

            <label className="fieldset-label flex-col items-start gap-1.5">
              <span className="text-[15px] font-semibold text-base-content">Description</span>
              <textarea
                required
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What this project inspects and why"
                className="textarea w-full text-base focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
              />
            </label>

            <label className="fieldset-label flex-col items-start gap-1.5">
              <span className="text-[15px] font-semibold text-base-content">Task type</span>
              <select
                value={taskType}
                onChange={(e) => setTaskType(e.target.value as ProjectTaskType)}
                className="select h-12 w-full text-base focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30"
              >
                {TASK_TYPE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>

            <div className="modal-action mt-2">
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                className="btn btn-ghost min-h-11 font-semibold"
              >
                Cancel
              </button>
              <button type="submit" disabled={saving} className="btn btn-primary min-h-11 font-bold">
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
