"use client";

import { useMemo, useRef, useState } from "react";
import type { Annotation, BBox } from "@/lib/imagesApi";
import type { Label } from "@/lib/labelsApi";

const DEFAULT_COLOR = "#6d28d9"; // --color-primary (tianyan)
const MIN_BOX_FRACTION = 0.01; // ignore accidental clicks that produce a near-zero box

// The backend stores bbox in YOLO convention: x/y is the box CENTRE
// (normalized 0–1), w/h its normalized size — see
// frontend/app/index/training-ai/LabelingTab.tsx and ai-service
// domain/media.go. An SVG <rect> and the drag gestures all work in
// top-left corners, so convert at those boundaries only and keep the
// centre form as the canonical wire format everywhere else.
const toTopLeft = (b: BBox): BBox => ({ x: b.x - b.w / 2, y: b.y - b.h / 2, w: b.w, h: b.h });
const toCentre = (b: BBox): BBox => ({ x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h });
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

type EditMode = "move"| "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

// Handle anchor points as fractions within the selected box, plus the CSS
// resize cursor each one should show.
const HANDLES: { mode: EditMode; fx: number; fy: number; cursor: string }[] = [
 { mode: "nw", fx: 0, fy: 0, cursor: "nwse-resize"},
 { mode: "n", fx: 0.5, fy: 0, cursor: "ns-resize"},
 { mode: "ne", fx: 1, fy: 0, cursor: "nesw-resize"},
 { mode: "e", fx: 1, fy: 0.5, cursor: "ew-resize"},
 { mode: "se", fx: 1, fy: 1, cursor: "nwse-resize"},
 { mode: "s", fx: 0.5, fy: 1, cursor: "ns-resize"},
 { mode: "sw", fx: 0, fy: 1, cursor: "nesw-resize"},
 { mode: "w", fx: 0, fy: 0.5, cursor: "ew-resize"},
];

interface AnnotationCanvasProps {
 imageUrl: string;
 annotations: Annotation[];
 labels: Label[];
 armedLabelId: string | null;
 selectedAnnotationId: string | null;
 onSelect: (annotationId: string | null) => void;
 onDraw: (bbox: BBox, labelId: string | null) => void;
 onUpdateBox: (annotationId: string, bbox: BBox) => void;
 saving: boolean;
}

function labelColor(labelId: string | undefined | null, labels: Label[]): string {
 return labels.find((l) => l.id === labelId)?.color ?? DEFAULT_COLOR;
}

/**
 *Image with an SVG overlay for bounding boxes.
 * - Drag on empty canvas to draw a box; on release a popover picks its label.
 * - Click a box to select it (also selectable from the side panel).
 * - A selected box gets a move surface + 8 resize handles (HTML, so the
 *handles stay square under the SVG's `preserveAspectRatio="none"`);
 *drag the body to move, a handle to resize (min-size clamped, kept in
 * [0,1]). The change persists on pointer-up via `onUpdateBox`.
 */
export function AnnotationCanvas({
 imageUrl,
 annotations,
 labels,
 armedLabelId,
 selectedAnnotationId,
 onSelect,
 onDraw,
 onUpdateBox,
 saving,
}: AnnotationCanvasProps) {
 const containerRef = useRef<HTMLDivElement>(null);
 const [draft, setDraft] = useState<BBox | null>(null); // live drag rect (top-left)
 const [pending, setPending] = useState<BBox | null>(null); // finished rect (top-left) awaiting a label
 const [query, setQuery] = useState("");
 const dragStart = useRef<{ x: number; y: number } | null>(null);

 // Move/resize of the selected box. `editRect` is non-null only while a
 // handle/body drag is in flight; `editRef` holds the drag origin so the
 // pointer-up commit reads live values without a stale closure.
 const [editRect, setEditRect] = useState<BBox | null>(null);
 const editRef = useRef<{ mode: EditMode; sx: number; sy: number; base: BBox; live: BBox } | null>(
 null
 );

 const toFraction = (clientX: number, clientY: number) => {
 const rect = containerRef.current!.getBoundingClientRect();
 return {
 x: clamp((clientX - rect.left) / rect.width, 0, 1),
 y: clamp((clientY - rect.top) / rect.height, 0, 1),
 };
 };

 const handlePointerDown = (event: React.PointerEvent) => {
 if (saving || pending) return;
 (event.target as Element).setPointerCapture(event.pointerId);
 dragStart.current = toFraction(event.clientX, event.clientY);
 setDraft({ x: dragStart.current.x, y: dragStart.current.y, w: 0, h: 0 });
 onSelect(null);
 };

 const handlePointerMove = (event: React.PointerEvent) => {
 if (!dragStart.current) return;
 const current = toFraction(event.clientX, event.clientY);
 const x = Math.min(dragStart.current.x, current.x);
 const y = Math.min(dragStart.current.y, current.y);
 const w = Math.abs(current.x - dragStart.current.x);
 const h = Math.abs(current.y - dragStart.current.y);
 setDraft({ x, y, w, h });
 };

 const handlePointerUp = () => {
 if (draft && draft.w > MIN_BOX_FRACTION && draft.h > MIN_BOX_FRACTION) {
 setPending(draft); // keep it on screen; the popover assigns its label
 setQuery("");
 }
 dragStart.current = null;
 setDraft(null);
 };

 const closePicker = () => {
 setPending(null);
 setQuery("");
 };

 const commit = (labelId: string | null) => {
 if (pending) onDraw(toCentre(pending), labelId); // pending is top-left; wire format is centre
 closePicker();
 };

 const filtered = useMemo(() => {
 const q = query.trim().toLowerCase();
 return q ? labels.filter((l) => l.name.toLowerCase().includes(q)) : labels;
 }, [labels, query]);

 const selectedAnn = annotations.find((a) => a.id === selectedAnnotationId && a.bbox) ?? null;
 const selRect = editRect ?? (selectedAnn?.bbox ? toTopLeft(selectedAnn.bbox) : null);

 const beginEdit = (mode: EditMode, event: React.PointerEvent) => {
 if (!selectedAnn?.bbox || saving) return;
 event.stopPropagation();
 (event.currentTarget as Element).setPointerCapture(event.pointerId);
 const base = toTopLeft(selectedAnn.bbox);
 const p = toFraction(event.clientX, event.clientY);
 editRef.current = { mode, sx: p.x, sy: p.y, base, live: base };
 setEditRect(base);
 };

 const moveEdit = (event: React.PointerEvent) => {
 const st = editRef.current;
 if (!st) return;
 const p = toFraction(event.clientX, event.clientY);
 const dx = p.x - st.sx;
 const dy = p.y - st.sy;
 const r0 = st.base;
 let next: BBox;
 if (st.mode === "move") {
 next = {
 x: clamp(r0.x + dx, 0, 1 - r0.w),
 y: clamp(r0.y + dy, 0, 1 - r0.h),
 w: r0.w,
 h: r0.h,
 };
 } else {
 let x1 = r0.x;
 let y1 = r0.y;
 let x2 = r0.x + r0.w;
 let y2 = r0.y + r0.h;
 if (st.mode.includes("w")) x1 = clamp(r0.x + dx, 0, x2 - MIN_BOX_FRACTION);
 if (st.mode.includes("e")) x2 = clamp(r0.x + r0.w + dx, x1 + MIN_BOX_FRACTION, 1);
 if (st.mode.includes("n")) y1 = clamp(r0.y + dy, 0, y2 - MIN_BOX_FRACTION);
 if (st.mode.includes("s")) y2 = clamp(r0.y + r0.h + dy, y1 + MIN_BOX_FRACTION, 1);
 next = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
 }
 st.live = next;
 setEditRect(next);
 };

 const endEdit = () => {
 const st = editRef.current;
 editRef.current = null;
 if (st && selectedAnn) {
 const o = st.base;
 const n = st.live;
 const moved =
 Math.abs(n.x - o.x) + Math.abs(n.y - o.y) + Math.abs(n.w - o.w) + Math.abs(n.h - o.h) > 0.001;
 if (moved) onUpdateBox(selectedAnn.id, toCentre(n));
 }
 setEditRect(null);
 };

 // Popover anchor: below the box, flipped above when the box sits low;
 // clamped horizontally so a box near the right edge doesn't push it off.
 const pickerStyle = pending
 ? (() => {
 const flipUp = pending.y + pending.h > 0.72;
 const left = Math.min(Math.max(pending.x, 0), 0.62);
 return {
 left: `${left * 100}%`,
 top: `${(flipUp ? pending.y : pending.y + pending.h) * 100}%`,
 transform: flipUp ? "translateY(-100%)" : undefined,
 marginTop: flipUp ? "-6px" : "6px",
 } as React.CSSProperties;
 })()
 : undefined;

 const previewColor = labelColor(armedLabelId, labels);
 const showEditLayer = selRect && !draft && !pending && !saving;

 return (
 <div
 ref={containerRef}
 onPointerDown={handlePointerDown}
 onPointerMove={handlePointerMove}
 onPointerUp={handlePointerUp}
 className={`relative w-full touch-none select-none rounded-box border border-base-300 ${
 saving ? "cursor-wait" : pending ? "cursor-default" : "cursor-crosshair"
 }`}
 >
 {/* not `overflow-hidden` on the container — that clips the label
 popover; boxes are coordinate-clamped so they never overflow, and
 the image carries its own rounded corners. */}
 {/* eslint-disable-next-line @next/next/no-img-element -- a blob: object URL, next/image can't optimize it and doesn't need to */}
 <img src={imageUrl} alt="" className="block w-full select-none rounded-box" draggable={false} />

 <svg
 className="pointer-events-none absolute inset-0 h-full w-full"
 preserveAspectRatio="none"
 viewBox="0 0 100 100"
 >
 {annotations.map((a) => {
 if (!a.bbox) return null;
 const color = labelColor(a.label_id, labels);
 const selected = a.id === selectedAnnotationId;
 const r = selected && selRect ? selRect : toTopLeft(a.bbox);
 return (
 <g key={a.id}>
 <rect
 x={r.x * 100}
 y={r.y * 100}
 width={r.w * 100}
 height={r.h * 100}
 fill={selected ? `${color}33` : "transparent"}
 stroke={color}
 // `vectorEffect="non-scaling-stroke"` makes this a literal
 // screen-pixel width, not a fraction of the 100-unit
 // viewBox — 0.35 rendered as under half a pixel, invisible
 // on any real display. These are real px now.
 strokeWidth={selected ? 2.5 : 1.75}
 vectorEffect="non-scaling-stroke"
 className="pointer-events-auto cursor-pointer"
 onPointerDown={(e) => {
 e.stopPropagation();
 onSelect(a.id);
 }}
 />
 {a.label_name && (
 <text
 x={r.x * 100}
 y={Math.max(2, r.y * 100 - 1)}
 fill={color}
 fontSize="3"
 className="select-none"
 >
 {a.label_name}
 </text>
 )}
 </g>
 );
 })}

 {draft && (
 <rect
 x={draft.x * 100}
 y={draft.y * 100}
 width={draft.w * 100}
 height={draft.h * 100}
 fill={`${previewColor}22`}
 stroke={previewColor}
 strokeDasharray="4"
 strokeWidth={1.75}
 vectorEffect="non-scaling-stroke"
 />
 )}

 {pending && (
 <rect
 x={pending.x * 100}
 y={pending.y * 100}
 width={pending.w * 100}
 height={pending.h * 100}
 fill={`${previewColor}22`}
 stroke={previewColor}
 strokeWidth={2}
 vectorEffect="non-scaling-stroke"
 />
 )}
 </svg>

 {/* Move + resize layer for the selected box (HTML so handles stay square). */}
 {showEditLayer && selRect && (
 <div className="pointer-events-none absolute inset-0 z-10">
 <div
 className="pointer-events-auto absolute cursor-move"
 style={{
 left: `${selRect.x * 100}%`,
 top: `${selRect.y * 100}%`,
 width: `${selRect.w * 100}%`,
 height: `${selRect.h * 100}%`,
 }}
 onPointerDown={(e) => beginEdit("move", e)}
 onPointerMove={moveEdit}
 onPointerUp={endEdit}
 />
 {HANDLES.map((hd) => (
 <div
 key={hd.mode}
 className="pointer-events-auto absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-base-100 bg-primary"
 style={{
 left: `${(selRect.x + hd.fx * selRect.w) * 100}%`,
 top: `${(selRect.y + hd.fy * selRect.h) * 100}%`,
 cursor: hd.cursor,
 }}
 onPointerDown={(e) => beginEdit(hd.mode, e)}
 onPointerMove={moveEdit}
 onPointerUp={endEdit}
 />
 ))}
 </div>
 )}

 {pending && (
 <>
 {/* click-away / Esc discards the just-drawn box */}
 <div className="absolute inset-0 z-10"onPointerDown={closePicker} />
 <div
 className="absolute z-20 w-56 rounded-box border border-base-300 bg-base-100 p-2 shadow-lg"
 style={pickerStyle}
 onPointerDown={(e) => e.stopPropagation()}
 >
 <input
 autoFocus
 type="text"
 value={query}
 onChange={(e) => setQuery(e.target.value)}
 onKeyDown={(e) => {
 if (e.key === "Escape") closePicker();
 if (e.key === "Enter") commit(filtered[0]?.id ?? null);
 }}
 placeholder="Filter labels…"
 className="input input-sm mb-2 w-full"
 />
 <div className="flex max-h-52 flex-col gap-0.5 overflow-y-auto">
 <button
 type="button"
 onClick={() => commit(null)}
 className="flex items-center gap-2 rounded-field px-2 py-1.5 text-left text-sm hover:bg-base-200"
 >
 <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-base-content/30"/>
 <span className="text-base-content/60">No label</span>
 </button>
 {filtered.map((label) => (
 <button
 key={label.id}
 type="button"
 onClick={() => commit(label.id)}
 className={`flex items-center gap-2 rounded-field px-2 py-1.5 text-left text-sm hover:bg-base-200 ${
 label.id === armedLabelId ? "bg-primary/10" : ""
 }`}
 >
 <span
 className="h-2.5 w-2.5 shrink-0 rounded-full"
 style={{ backgroundColor: label.color ?? DEFAULT_COLOR }}
 />
 <span className="truncate">{label.name}</span>
 </button>
 ))}
 {filtered.length === 0 && (
 <p className="px-2 py-2 text-center text-xs text-base-content/40">No matching label</p>
 )}
 </div>
 </div>
 </>
 )}

 {saving && (
 <div className="absolute top-2 right-2 z-30 rounded-field bg-base-100/80 px-2 py-1 text-xs backdrop-blur">
 <span className="loading loading-spinner loading-xs"/>
 </div>
 )}
 </div>
 );
}
