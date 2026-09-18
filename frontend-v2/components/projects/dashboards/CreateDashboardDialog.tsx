"use client";

import { useRef, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import type { ProjectDashboard } from "@/lib/dashboardsApi";

interface CreateDashboardDialogProps {
 onCreate: (input: { name: string; description: string }) => Promise<ProjectDashboard>;
}

export function CreateDashboardDialog({ onCreate }: CreateDashboardDialogProps) {
 const dialogRef = useRef<HTMLDialogElement>(null);
 const [name, setName] = useState("");
 const [description, setDescription] = useState("");
 const [saving, setSaving] = useState(false);
 const [error, setError] = useState<string | null>(null);

 const open = () => {
 setName("");
 setDescription("");
 setError(null);
 dialogRef.current?.showModal();
 };

 const submit = async (event: FormEvent) => {
 event.preventDefault();
 if (!name.trim() || saving) return;
 setSaving(true);
 setError(null);
 try {
 await onCreate({ name, description });
 dialogRef.current?.close();
 } catch (err) {
 setError(err instanceof Error ? err.message : "Failed to create dashboard.");
 } finally {
 setSaving(false);
 }
 };

 return (
 <>
 <button type="button"onClick={open} className="btn btn-outline btn-sm">
 <Plus size={14} /> New dashboard
 </button>

 <dialog ref={dialogRef} className="modal">
 <div className="modal-box max-w-sm">
 <h3 className="text-base font-semibold">New dashboard</h3>
 <form className="mt-4 flex flex-col gap-4"onSubmit={submit}>
 {error && (
 <div role="alert"className="alert alert-error py-2 text-sm">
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
 className="input w-full"
 />
 </label>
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
 <button type="button"onClick={() => dialogRef.current?.close()} className="btn btn-ghost btn-sm">
 Cancel
 </button>
 <button type="submit"disabled={saving} className="btn btn-primary btn-sm">
 {saving && <span className="loading loading-spinner loading-xs"/>}
 Create
 </button>
 </div>
 </form>
 </div>
 <form method="dialog"className="modal-backdrop">
 <button aria-label="Close">close</button>
 </form>
 </dialog>
 </>
 );
}
