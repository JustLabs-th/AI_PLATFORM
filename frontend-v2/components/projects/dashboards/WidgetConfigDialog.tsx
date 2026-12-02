"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { EventCatalogEntry } from "@/lib/eventsApi";
import type { DashboardWidget, Measure, WidgetType } from "@/lib/dashboardsApi";
import { TableWidgetConfig } from "./TableWidgetConfig";

const WIDGET_TYPES: WidgetType[] = ["kpi", "line", "bar", "pie", "table", "latest_evidence", "live"];
const MEASURES: Measure[] = ["count", "sum", "avg", "min", "max", "distinct_count"];
const WIDTHS = [3, 4, 6, 8, 12] as const;
const isAnalytic = (t: WidgetType) => t !== "table" && t !== "latest_evidence" && t !== "live";

interface WidgetConfigDialogProps {
 catalog: EventCatalogEntry[];
 /** Camera keys across the project's Edges, for live widgets. */
 cameraKeys: string[];
 /** How many "camera N of each Edge" positions to offer (the most cameras any Edge has). */
 slotCount: number;
 /** null → not open; a widget → editing/adding it */
 widget: DashboardWidget | null;
 onApply: (widget: DashboardWidget) => void;
 onClose: () => void;
}

export function WidgetConfigDialog({ catalog, cameraKeys, slotCount, widget, onApply, onClose }: WidgetConfigDialogProps) {
 const dialogRef = useRef<HTMLDialogElement>(null);
 const [form, setForm] = useState<DashboardWidget | null>(widget);

 // Sync the local editing copy when the parent opens a (different) widget,
 // and open/close the native dialog to match. Microtask-deferred so the
 // setState isn't synchronous in the effect body (react-hooks house pattern).
 useEffect(() => {
 Promise.resolve().then(() => {
 if (widget) {
 setForm(widget);
 dialogRef.current?.showModal();
 } else {
 dialogRef.current?.close();
 }
 });
 }, [widget]);

 const patch = (p: Partial<DashboardWidget>) => setForm((f) => (f ? { ...f, ...p } : f));

 const fields = useMemo(() => {
 if (!form) return [];
 return (
 catalog.find(
 (c) => c.event_type === form.event_type && c.schema_version === (form.schema_version || 1)
 )?.fields ?? []
 );
 }, [catalog, form]);

 if (!form) return <dialog ref={dialogRef} className="modal"onClose={onClose} />;

 const groupValue = form.time_bucket ? `time:${form.time_bucket}` : form.dimension || "";
 const filter = form.filters?.[0];

 return (
 <dialog ref={dialogRef} className="modal"onClose={onClose}>
 <div className="modal-box max-w-lg">
 <h3 className="text-base font-semibold">Configure widget</h3>

 <div className="mt-4 flex flex-col gap-3">
 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Title</span>
 <input
 className="input input-sm w-full"
 value={form.title}
 onChange={(e) => patch({ title: e.target.value })}
 />
 </label>

 <div className="grid grid-cols-2 gap-3">
 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Type</span>
 <select
 className="select select-sm"
 value={form.type}
 onChange={(e) => patch({ type: e.target.value as WidgetType })}
 >
 {WIDGET_TYPES.map((t) => (
 <option key={t} value={t}>
 {t.replace("_", "")}
 </option>
 ))}
 </select>
 </label>

 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Event type</span>
 <select
 className="select select-sm"
 value={form.event_type ?? ""}
 onChange={(e) => {
 const entry = catalog.find((c) => c.event_type === e.target.value);
 patch({
 event_type: e.target.value || undefined,
 schema_version: entry?.schema_version || 1,
 });
 }}
 >
 <option value="">All Events</option>
 {catalog.map((c) => (
 <option key={`${c.event_type}-${c.schema_version}`} value={c.event_type}>
 {c.event_type} (v{c.schema_version})
 </option>
 ))}
 </select>
 </label>
 </div>

 {form.type === "table" && <TableWidgetConfig fields={fields} widget={form} onChange={patch} />}

 {form.type === "live" && (
 <div className="grid grid-cols-2 gap-3">
 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Camera</span>
 <select
 className="select select-sm"
 value={form.camera_slot ? `slot:${form.camera_slot}` : form.camera_key ? `key:${form.camera_key}` : ""}
 onChange={(e) => {
 const [kind, ...rest] = e.target.value.split(":");
 const value = rest.join(":");
 if (kind === "slot") patch({ camera_slot: Number(value), camera_key: undefined });
 else if (kind === "key") patch({ camera_key: value, camera_slot: undefined });
 else patch({ camera_key: undefined, camera_slot: undefined });
 }}
 >
 <option value="">Select camera</option>
 <optgroup label="Auto: each Edge plays its own camera">
 {Array.from({ length: Math.max(slotCount, form.camera_slot ?? 0) }, (_, i) => (
 <option key={i + 1} value={`slot:${i + 1}`}>
 Camera {i + 1} of each Edge
 </option>
 ))}
 </optgroup>
 <optgroup label="One specific camera">
 {(form.camera_key && !cameraKeys.includes(form.camera_key) ? [form.camera_key, ...cameraKeys] : cameraKeys).map((key) => (
 <option key={key} value={`key:${key}`}>
 {key}
 </option>
 ))}
 </optgroup>
 </select>
 </label>
 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">View</span>
 <select
 className="select select-sm"
 value={form.live_mode ?? "ai"}
 onChange={(e) => patch({ live_mode: e.target.value as "raw" | "ai" })}
 >
 <option value="ai">AI overlay</option>
 <option value="raw">Raw</option>
 </select>
 </label>
 <p className="col-span-2 text-xs text-base-content/55">
 Plays only on the Edge display (:9090/display); the dashboard here shows a placeholder.
 </p>
 {form.camera_slot ? (
 <p className="col-span-2 text-xs text-base-content/55">
 Each Edge plays its own camera {form.camera_slot} (its cameras sorted by name). An Edge with fewer cameras leaves
 this widget out, so nothing shows an error there.
 </p>
 ) : form.camera_key ? (
 <p className="col-span-2 text-xs text-warning">
 Only an Edge that has {form.camera_key} shows this widget; every other Edge leaves it out. Pick a camera
 position above to use it on all Edges.
 </p>
 ) : null}
 </div>
 )}

 {isAnalytic(form.type) && (
 <>
 <div className="grid grid-cols-2 gap-3">
 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Measure</span>
 <select
 className="select select-sm"
 value={form.measure}
 onChange={(e) => patch({ measure: e.target.value as Measure })}
 >
 {MEASURES.map((m) => (
 <option key={m} value={m}>
 {m}
 </option>
 ))}
 </select>
 </label>

 {form.measure !== "count"&& (
 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Measure field</span>
 <select
 className="select select-sm"
 value={form.measure_field ?? ""}
 onChange={(e) => patch({ measure_field: e.target.value || undefined })}
 >
 <option value="">—</option>
 {fields.map((f) => (
 <option key={f.name} value={`payload.${f.name}`}>
 {f.name} ({f.type})
 </option>
 ))}
 </select>
 </label>
 )}
 </div>

 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Group / time bucket</span>
 <select
 className="select select-sm"
 value={groupValue}
 onChange={(e) => {
 const v = e.target.value;
 patch({
 time_bucket: v.startsWith("time:")
 ? (v.slice(5) as DashboardWidget["time_bucket"])
 : undefined,
 dimension: v.startsWith("time:") || !v ? undefined : v,
 });
 }}
 >
 <option value="">No grouping</option>
 {["hour", "day", "week", "month"].map((v) => (
 <option key={v} value={`time:${v}`}>
 Time: {v}
 </option>
 ))}
 <option value="camera_key">Camera</option>
 <option value="edge_key">Edge</option>
 {fields.map((f) => (
 <option key={f.name} value={`payload.${f.name}`}>
 {f.name}
 </option>
 ))}
 </select>
 </label>

 <div className="flex items-end gap-2">
 <label className="flex flex-1 flex-col gap-1">
 <span className="text-xs text-base-content/60">Condition field</span>
 <select
 className="select select-sm"
 value={filter?.field ?? ""}
 onChange={(e) =>
 patch({
 filters: e.target.value
 ? [{ field: e.target.value, operator: filter?.operator ?? "eq", value: filter?.value ?? ""}]
 : [],
 })
 }
 >
 <option value="">None</option>
 <option value="camera_key">Camera</option>
 <option value="edge_key">Edge</option>
 {fields.map((f) => (
 <option key={f.name} value={`payload.${f.name}`}>
 {f.name}
 </option>
 ))}
 </select>
 </label>
 {filter && (
 <>
 <select
 className="select select-sm"
 value={filter.operator}
 onChange={(e) =>
 patch({ filters: [{ ...filter, operator: e.target.value as "eq"| "ne" | "contains" }] })
 }
 >
 <option value="eq">=</option>
 <option value="ne">≠</option>
 <option value="contains">contains</option>
 </select>
 <input
 className="input input-sm w-28"
 value={String(filter.value ?? "")}
 onChange={(e) => patch({ filters: [{ ...filter, value: e.target.value }] })}
 />
 </>
 )}
 </div>
 </>
 )}

 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Width</span>
 <select
 className="select select-sm"
 value={form.width}
 onChange={(e) => patch({ width: Number(e.target.value) as DashboardWidget["width"] })}
 >
 {WIDTHS.map((w) => (
 <option key={w} value={w}>
 {w}/12 columns
 </option>
 ))}
 </select>
 </label>
 </div>

 <div className="modal-action mt-5">
 <button type="button"onClick={() => dialogRef.current?.close()} className="btn btn-ghost btn-sm">
 Cancel
 </button>
 <button
 type="button"
 disabled={!form.title.trim() || (form.type === "live" && !form.camera_key && !form.camera_slot)}
 onClick={() => {
 onApply({ ...form, title: form.title.trim() });
 dialogRef.current?.close();
 }}
 className="btn btn-primary btn-sm"
 >
 Apply
 </button>
 </div>
 </div>
 <form method="dialog"className="modal-backdrop">
 <button aria-label="Close">close</button>
 </form>
 </dialog>
 );
}
