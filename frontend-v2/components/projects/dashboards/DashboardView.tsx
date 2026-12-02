"use client";

import { useState } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import type { EventCatalogEntry } from "@/lib/eventsApi";
import {
 cloneDefinition,
 TIME_RANGES,
 type DashboardDefinition,
 type DashboardWidget,
 type ProjectDashboard,
} from "@/lib/dashboardsApi";
import { DashboardWidgetCard } from "./DashboardWidgetCard";
import { WidgetConfigDialog } from "./WidgetConfigDialog";
import { EdgeDisplaySettings } from "./EdgeDisplaySettings";
import { OpenEdgeDisplay } from "./OpenEdgeDisplay";
import { LiveCameraActions } from "./LiveCameraActions";
import { cameraSlotCount } from "@/lib/liveCameras";
import { useProjectEdges } from "@/hooks/useProjectEdges";
import { randomId } from "@/lib/uuid";

interface DashboardViewProps {
 projectKey: string;
 dashboard: ProjectDashboard;
 catalog: EventCatalogEntry[];
 onSave: (
 id: string,
 input: { name: string; description: string; definition: DashboardDefinition }
 ) => Promise<unknown>;
 onDelete: (id: string) => Promise<unknown>;
}

/**
 *Keyed by `dashboard.id` in the parent so it remounts (fresh draft) on
 *selection change — avoids syncing prop→state.
 */
export function DashboardView({
 projectKey,
 dashboard,
 catalog,
 onSave,
 onDelete,
}: DashboardViewProps) {
 const [draft, setDraft] = useState<DashboardDefinition>(cloneDefinition(dashboard.definition));
 const [name, setName] = useState(dashboard.name);
 const [dirty, setDirty] = useState(false);
 const [saving, setSaving] = useState(false);
 const [configWidget, setConfigWidget] = useState<DashboardWidget | null>(null);
 const { edges } = useProjectEdges(projectKey);
 const cameraKeys = Array.from(new Set(edges.flatMap((e) => (e.cameras ?? []).map((c) => c.camera_key)))).sort();

 const touch = () => setDirty(true);

 const upsertWidget = (w: DashboardWidget) => {
 setDraft((d) => ({
 ...d,
 widgets: d.widgets.some((x) => x.id === w.id)
 ? d.widgets.map((x) => (x.id === w.id ? w : x))
 : [...d.widgets, w],
 }));
 touch();
 };

 const deleteWidget = (id: string) => {
 setDraft((d) => ({ ...d, widgets: d.widgets.filter((x) => x.id !== id) }));
 touch();
 };

 const addWidget = () => {
 const first = catalog[0];
 setConfigWidget({
 id: randomId(),
 type: "kpi",
 title: "Event count",
 event_type: first?.event_type,
 schema_version: first?.schema_version ?? 1,
 measure: "count",
 width: 4,
 });
 };

 const save = async () => {
 setSaving(true);
 try {
 await onSave(dashboard.id, { name: name.trim() || dashboard.name, description: dashboard.description, definition: draft });
 setDirty(false);
 } finally {
 setSaving(false);
 }
 };

 return (
 <div className="flex flex-1 flex-col gap-4">
 <div className="flex flex-wrap items-center justify-between gap-3">
 <input
 value={name}
 onChange={(e) => {
 setName(e.target.value);
 touch();
 }}
 className="input input-ghost max-w-xs px-0 text-lg font-semibold"
 />
 <div className="flex items-center gap-2">
 <select
 className="select select-sm w-28"
 value={draft.global_filters.time_range}
 onChange={(e) => {
 setDraft((d) => ({ ...d, global_filters: { time_range: e.target.value } }));
 touch();
 }}
 >
 {TIME_RANGES.map((r) => (
 <option key={r} value={r}>
 {r}
 </option>
 ))}
 </select>
 <EdgeDisplaySettings
 value={draft.edge_display}
 edges={edges}
 onChange={(edge_display) => {
 setDraft((d) => ({ ...d, edge_display }));
 touch();
 }}
 />
 <OpenEdgeDisplay edges={edges} mapping={draft.edge_display} />
 <LiveCameraActions
 widgets={draft.widgets}
 edges={edges}
 onChange={(widgets) => {
 setDraft((d) => ({ ...d, widgets }));
 touch();
 }}
 />
 <button type="button"onClick={addWidget} className="btn btn-outline btn-sm">
 <Plus size={14} /> Widget
 </button>
 <button
 type="button"
 onClick={() => void save()}
 disabled={!dirty || saving}
 className="btn btn-primary btn-sm"
 >
 {saving ? <span className="loading loading-spinner loading-xs"/> : <Save size={14} />}
 Save
 </button>
 <button
 type="button"
 onClick={() => void onDelete(dashboard.id)}
 aria-label="Delete dashboard"
 className="btn btn-ghost btn-square btn-sm text-error"
 >
 <Trash2 size={15} />
 </button>
 </div>
 </div>

 {draft.widgets.length === 0 ? (
 <div className="rounded-box border border-dashed border-base-300 p-12 text-center text-sm text-base-content/50">
 No widgets yet — add one to build from retained Events.
 </div>
 ) : (
 <div className="grid grid-cols-12 gap-3">
 {draft.widgets.map((w) => (
 <DashboardWidgetCard
 key={w.id}
 projectKey={projectKey}
 widget={w}
 timeRange={draft.global_filters.time_range}
 editing
 onEdit={() => setConfigWidget(w)}
 onDelete={() => deleteWidget(w.id)}
 />
 ))}
 </div>
 )}

 <WidgetConfigDialog
 catalog={catalog}
 cameraKeys={cameraKeys}
 slotCount={cameraSlotCount(edges)}
 widget={configWidget}
 onApply={upsertWidget}
 onClose={() => setConfigWidget(null)}
 />
 </div>
 );
}
