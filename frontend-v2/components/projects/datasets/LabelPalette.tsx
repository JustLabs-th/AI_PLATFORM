"use client";

import { useState, type FormEvent } from "react";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import type { Label } from "@/lib/labelsApi";

const DEFAULT_COLOR = "#6d28d9"; // --color-primary (tianyan)

interface LabelPaletteProps {
 labels: Label[];
 onCreate: (input: { name: string; color: string }) => Promise<Label>;
 onUpdate: (labelId: string, input: { name: string; color: string }) => Promise<Label>;
 onDelete: (label: Label) => void;
}

/**
 *The project's annotation class list — shared across every dataset (see
 *lib/labelsApi.ts). List *order*is the model's class index mapping, so
 *new labels always append; nothing here ever re-sorts the list.
 */
export function LabelPalette({ labels, onCreate, onUpdate, onDelete }: LabelPaletteProps) {
 const [editingId, setEditingId] = useState<string | null>(null);
 const [adding, setAdding] = useState(false);

 return (
 <div className="rounded-box border border-base-300 bg-base-100">
 <div className="flex items-center justify-between border-b border-base-300 px-4 py-3">
 <h2 className="text-sm font-semibold">Labels</h2>
 {!adding && (
 <button
 type="button"
 onClick={() => setAdding(true)}
 aria-label="Add label"
 className="btn btn-ghost btn-square btn-xs"
 >
 <Plus size={15} />
 </button>
 )}
 </div>

 <ul className="flex flex-col gap-1 p-2">
 {labels.length === 0 && !adding && (
 <li className="px-2 py-4 text-center text-xs text-base-content/40">
 No labels yet.
 </li>
 )}
 {labels.map((label) =>
 editingId === label.id ? (
 <LabelForm
 key={label.id}
 initialName={label.name}
 initialColor={label.color ?? DEFAULT_COLOR}
 onCancel={() => setEditingId(null)}
 onSubmit={async (input) => {
 await onUpdate(label.id, input);
 setEditingId(null);
 }}
 />
 ) : (
 <li
 key={label.id}
 className="group flex items-center gap-2.5 rounded-field px-2.5 py-1.5 hover:bg-base-200"
 >
 <span
 className="h-3 w-3 shrink-0 rounded-full border border-base-content/10"
 style={{ backgroundColor: label.color ?? DEFAULT_COLOR }}
 />
 <span className="min-w-0 flex-1 truncate text-sm">{label.name}</span>
 <button
 type="button"
 onClick={() => setEditingId(label.id)}
 aria-label={`Edit ${label.name}`}
 className="btn btn-ghost btn-square btn-xs opacity-60 hover:opacity-100"
 >
 <Pencil size={12} />
 </button>
 <button
 type="button"
 onClick={() => onDelete(label)}
 aria-label={`Delete ${label.name}`}
 className="btn btn-ghost btn-square btn-xs text-base-content/40 hover:text-error"
 >
 <Trash2 size={12} />
 </button>
 </li>
 )
 )}
 {adding && (
 <LabelForm
 initialName=""
 initialColor={DEFAULT_COLOR}
 onCancel={() => setAdding(false)}
 onSubmit={async (input) => {
 await onCreate(input);
 setAdding(false);
 }}
 />
 )}
 </ul>
 </div>
 );
}

function LabelForm({
 initialName,
 initialColor,
 onCancel,
 onSubmit,
}: {
 initialName: string;
 initialColor: string;
 onCancel: () => void;
 onSubmit: (input: { name: string; color: string }) => Promise<void>;
}) {
 const [name, setName] = useState(initialName);
 const [color, setColor] = useState(initialColor);
 const [saving, setSaving] = useState(false);

 const handleSubmit = async (event: FormEvent) => {
 event.preventDefault();
 if (!name.trim() || saving) return;
 setSaving(true);
 try {
 await onSubmit({ name: name.trim(), color });
 } finally {
 setSaving(false);
 }
 };

 return (
 <li>
 <form onSubmit={handleSubmit} className="flex items-center gap-1.5 px-1 py-1">
 <input
 type="color"
 value={color}
 onChange={(e) => setColor(e.target.value)}
 aria-label="Label color"
 className="h-7 w-7 shrink-0 cursor-pointer rounded-field border border-base-300 bg-transparent p-0.5"
 />
 <input
 type="text"
 required
 autoFocus
 value={name}
 onChange={(e) => setName(e.target.value)}
 placeholder="e.g. scratch"
 className="input input-sm min-w-0 flex-1"
 />
 <button
 type="submit"
 disabled={saving}
 aria-label="Save"
 className="btn btn-ghost btn-square btn-xs text-success"
 >
 {saving ? <span className="loading loading-spinner loading-xs"/> : <Check size={14} />}
 </button>
 <button
 type="button"
 onClick={onCancel}
 aria-label="Cancel"
 className="btn btn-ghost btn-square btn-xs"
 >
 <X size={14} />
 </button>
 </form>
 </li>
 );
}
