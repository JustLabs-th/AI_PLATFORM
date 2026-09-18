"use client";

import { useState } from "react";
import type { EventCatalogEntry, EventFilters as Filters } from "@/lib/eventsApi";
import type { ProjectEdge } from "@/lib/projectEdgesApi";

interface EventFiltersProps {
 filters: Filters;
 catalog: EventCatalogEntry[];
 edges: ProjectEdge[];
 onChange: (patch: Partial<Filters>) => void;
}

export function EventFilters({ filters, catalog, edges, onChange }: EventFiltersProps) {
 const eventTypes = Array.from(new Set(catalog.map((c) => c.event_type))).sort();

 // Camera key is an exact-match text field — commit on blur / Enter, not
 // per keystroke (each commit refetches). Local state is the source of
 // truth for the input; `filters.cameraKey` only ever changes via this
 // component, so there's nothing to sync back.
 const [camera, setCamera] = useState(filters.cameraKey ?? "");
 const commitCamera = () => {
 if ((filters.cameraKey ?? "") !== camera) onChange({ cameraKey: camera });
 };

 return (
 <div className="flex flex-wrap items-end gap-3">
 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Event type</span>
 <select
 className="select select-sm w-48"
 value={filters.eventType ?? ""}
 onChange={(e) => onChange({ eventType: e.target.value })}
 >
 <option value="">All types</option>
 {eventTypes.map((t) => (
 <option key={t} value={t}>
 {t}
 </option>
 ))}
 </select>
 </label>

 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Edge</span>
 <select
 className="select select-sm w-48"
 value={filters.edgeKey ?? ""}
 onChange={(e) => onChange({ edgeKey: e.target.value })}
 >
 <option value="">All edges</option>
 {edges.map((edge) => (
 <option key={edge.id} value={edge.edge_key}>
 {edge.name || edge.edge_key}
 </option>
 ))}
 </select>
 </label>

 <label className="flex flex-col gap-1">
 <span className="text-xs text-base-content/60">Camera key</span>
 <input
 type="text"
 value={camera}
 onChange={(e) => setCamera(e.target.value)}
 onBlur={commitCamera}
 onKeyDown={(e) => {
 if (e.key === "Enter") commitCamera();
 }}
 placeholder="exact match"
 className="input input-sm w-40 font-mono"
 />
 </label>
 </div>
 );
}
