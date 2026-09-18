"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { BarChart3 } from "lucide-react";
import { useDashboards } from "@/hooks/useDashboards";
import { CreateDashboardDialog } from "@/components/projects/dashboards/CreateDashboardDialog";
import { DashboardView } from "@/components/projects/dashboards/DashboardView";

/**
 *Project Dashboards — build widgets (kpi / line / bar / pie via Recharts,
 *plus recent-Event and latest-evidence feeds) over retained Workflow
 *Events, no SQL. Widget aggregation is `POST /v1/projects/{key}/events/
 *analytics`; the dashboard definition is stored via
 * `PUT .../dashboards/{id}`.
 */
export default function ProjectDashboardsPage() {
 const { projectKey } = useParams<{ projectKey: string }>();
 const { dashboards, catalog, loading, error, create, save, remove } = useDashboards(projectKey);
 const [selectedId, setSelectedId] = useState<string | null>(null);

 const selected =
 dashboards.find((d) => d.id === selectedId) ?? dashboards[0] ?? null;

 return (
 <main className="flex flex-1 flex-col gap-4 p-6">
 <div className="flex flex-wrap items-center justify-between gap-3">
 <div className="flex items-center gap-3">
 <h1 className="text-lg font-semibold">Dashboards</h1>
 {dashboards.length > 0 && (
 <select
 className="select select-sm w-56"
 value={selected?.id ?? ""}
 onChange={(e) => setSelectedId(e.target.value)}
 >
 {dashboards.map((d) => (
 <option key={d.id} value={d.id}>
 {d.name}
 </option>
 ))}
 </select>
 )}
 </div>
 <CreateDashboardDialog onCreate={create} />
 </div>

 {error && (
 <div role="alert" className="alert alert-error text-sm">
 <span>{error}</span>
 </div>
 )}

 {loading ? (
 <div className="flex justify-center py-16">
 <span className="loading loading-spinner loading-lg text-primary"/>
 </div>
 ) : !selected ? (
 <div className="flex flex-col items-center gap-2 rounded-box border border-dashed border-base-300 p-12 text-center text-base-content/50">
 <BarChart3 size={32} className="text-base-content/25"/>
 <p className="text-sm">Create your first dashboard.</p>
 <p className="text-xs">Build widgets from retained Workflow Events — no SQL.</p>
 </div>
 ) : (
 <DashboardView
 key={selected.id}
 projectKey={projectKey}
 dashboard={selected}
 catalog={catalog}
 onSave={save}
 onDelete={async (id) => {
 await remove(id);
 setSelectedId(null);
 }}
 />
 )}
 </main>
 );
}
