"use client";

import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import type { ImportModelInput } from "@/lib/modelsApi";

interface ImportModelDialogProps {
 onImport: (input: ImportModelInput) => Promise<void>;
}

/** Upload a ready `.pt` straight into the registry — no training job. */
export function ImportModelDialog({ onImport }: ImportModelDialogProps) {
 const dialogRef = useRef<HTMLDialogElement>(null);
 const [file, setFile] = useState<File | null>(null);
 const [name, setName] = useState("");
 const [taskType, setTaskType] = useState<"detect"| "pose">("detect");
 const [classNames, setClassNames] = useState("");
 const [busy, setBusy] = useState(false);
 const [error, setError] = useState<string | null>(null);

 const open = () => {
 setFile(null);
 setName("");
 setTaskType("detect");
 setClassNames("");
 setError(null);
 dialogRef.current?.showModal();
 };

 const pickFile = (f: File | undefined) => {
 if (!f) return;
 if (!f.name.toLowerCase().endsWith(".pt")) {
 setError("Please choose a .pt model file.");
 return;
 }
 setError(null);
 setFile(f);
 if (!name) setName(f.name.replace(/\.pt$/i, ""));
 };

 const submit = async () => {
 if (!file || busy) return;
 setBusy(true);
 setError(null);
 try {
 await onImport({
 file,
 name,
 taskType,
 classNames: classNames.split(",").map((s) => s.trim()).filter(Boolean),
 });
 dialogRef.current?.close();
 } catch (err) {
 setError(err instanceof Error ? err.message : "Import failed.");
 } finally {
 setBusy(false);
 }
 };

 return (
 <>
 <button type="button"onClick={open} className="btn btn-outline btn-sm">
 <Upload size={14} /> Import model
 </button>

 <dialog ref={dialogRef} className="modal">
 <div className="modal-box max-w-md">
 <h3 className="text-base font-semibold">Import a model</h3>
 <p className="mt-1 text-sm text-base-content/60">
 Adds a ready `.pt` file as a pretrained version. Class names must match the model&apos;s
 output order.
 </p>

 <div className="mt-5 flex flex-col gap-4">
 {error && (
 <div role="alert"className="alert alert-error py-2 text-sm">
 <span>{error}</span>
 </div>
 )}

 <label className="btn btn-outline btn-sm w-fit">
 <Upload size={14} />
 {file ? file.name : "Choose .pt file"}
 <input
 type="file"
 accept=".pt"
 hidden
 onChange={(e) => {
 pickFile(e.target.files?.[0]);
 e.target.value = "";
 }}
 />
 </label>

 <label className="flex flex-col items-start gap-1.5">
 <span className="text-sm text-base-content/80">Name</span>
 <input
 type="text"
 value={name}
 onChange={(e) => setName(e.target.value)}
 placeholder="e.g. line3-defect-v2"
 className="input w-full"
 />
 </label>

 <label className="flex flex-col items-start gap-1.5">
 <span className="text-sm text-base-content/80">Task type</span>
 <select
 className="select w-full"
 value={taskType}
 onChange={(e) => setTaskType(e.target.value as "detect"| "pose")}
 >
 <option value="detect">detect</option>
 <option value="pose">pose</option>
 </select>
 </label>

 <label className="flex flex-col items-start gap-1.5">
 <span className="text-sm text-base-content/80">
 Class names <span className="text-base-content/40">(comma-separated)</span>
 </span>
 <input
 type="text"
 value={classNames}
 onChange={(e) => setClassNames(e.target.value)}
 placeholder="scratch, dent, crack"
 className="input w-full"
 />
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
 disabled={!file || busy}
 className="btn btn-primary btn-sm"
 >
 {busy && <span className="loading loading-spinner loading-xs"/>}
 Import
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
