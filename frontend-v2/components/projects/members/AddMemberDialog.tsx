"use client";

import { useRef, useState } from "react";
import { UserPlus } from "lucide-react";
import type { ProjectRole } from "@/lib/projectMembersApi";

interface AddMemberDialogProps {
 onAdd: (input: { employeeId: string; role: ProjectRole }) => Promise<void>;
}

export function AddMemberDialog({ onAdd }: AddMemberDialogProps) {
 const dialogRef = useRef<HTMLDialogElement>(null);
 const [employeeId, setEmployeeId] = useState("");
 const [role, setRole] = useState<ProjectRole>("member");
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState<string | null>(null);

 const open = () => {
 setEmployeeId("");
 setRole("member");
 setError(null);
 dialogRef.current?.showModal();
 };

 const submit = async () => {
 const id = employeeId.trim();
 if (!id || busy) return;
 setBusy(true);
 setError(null);
 try {
 await onAdd({ employeeId: id, role });
 dialogRef.current?.close();
 } catch (err) {
 setError(err instanceof Error ? err.message : "Failed to add member.");
 } finally {
 setBusy(false);
 }
 };

 return (
 <>
 <button type="button"onClick={open} className="btn btn-primary btn-sm">
 <UserPlus size={14} /> Add member
 </button>

 <dialog ref={dialogRef} className="modal">
 <div className="modal-box max-w-sm">
 <h3 className="text-base font-semibold">Add project member</h3>
 <p className="mt-1 text-sm text-base-content/60">
 The employee must already have an active SRT AI VISION PLATFORM account.
 </p>

 <div className="mt-5 flex flex-col gap-4">
 {error && (
 <div role="alert"className="alert alert-error py-2 text-sm">
 <span>{error}</span>
 </div>
 )}

 <label className="flex flex-col items-start gap-1.5">
 <span className="text-sm text-base-content/80">Employee ID</span>
 <input
 type="text"
 autoFocus
 value={employeeId}
 onChange={(e) => setEmployeeId(e.target.value)}
 onKeyDown={(e) => {
 if (e.key === "Enter") void submit();
 }}
 className="input w-full"
 />
 </label>

 <label className="flex flex-col items-start gap-1.5">
 <span className="text-sm text-base-content/80">Role</span>
 <select
 className="select w-full"
 value={role}
 onChange={(e) => setRole(e.target.value as ProjectRole)}
 >
 <option value="member">Member</option>
 <option value="owner">Owner</option>
 </select>
 </label>
 </div>

 <div className="modal-action mt-6">
 <button
 type="button"
 onClick={() => dialogRef.current?.close()}
 disabled={busy}
 className="btn btn-ghost btn-sm"
 >
 Cancel
 </button>
 <button
 type="button"
 onClick={() => void submit()}
 disabled={!employeeId.trim() || busy}
 className="btn btn-primary btn-sm"
 >
 {busy && <span className="loading loading-spinner loading-xs"/>}
 Add member
 </button>
 </div>
 </div>
 <form method="dialog"className="modal-backdrop">
 <button aria-label="Close"disabled={busy}>
 close
 </button>
 </form>
 </dialog>
 </>
 );
}
