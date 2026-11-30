"use client";

import Link from "next/link";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import type { WorkflowEvent } from "@/lib/eventsApi";

function when(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toLocaleDateString("en-US", { day: "2-digit", month: "short" })} ${d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`;
}

const columns: DataTableColumn<WorkflowEvent>[] = [
  {
    key: "occurred_at",
    header: "Time",
    className: "whitespace-nowrap font-mono text-xs",
    render: (e) => when(e.occurred_at),
  },
  {
    key: "event_type",
    header: "Event",
    render: (e) => <span className="badge badge-sm badge-ghost font-mono">{e.event_type}</span>,
  },
  { key: "edge", header: "Edge", render: (e) => e.edge_name || e.edge_key },
  {
    key: "camera",
    header: "Camera",
    className: "font-mono text-xs",
    render: (e) => e.source?.camera_id ?? "-",
  },
  {
    key: "id",
    header: "Event ID",
    className: "font-mono text-xs text-base-content/50",
    render: (e) => e.event_id.slice(0, 8),
  },
];

interface RecentEventsLogProps {
  events: WorkflowEvent[];
  total: number;
  historyHref: string;
}

/** The latest Events of the project. Payloads are not shown here; Event History owns the detail view. */
export function RecentEventsLog({ events, total, historyHref }: RecentEventsLogProps) {
  return (
    <div className="rounded-box border border-base-300 bg-base-100 p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">Project log</p>
          <p className="text-xs text-base-content/60">
            Latest Events received for this project ({total.toLocaleString()} in total)
          </p>
        </div>
        <Link href={historyHref} className="btn btn-ghost btn-xs">
          Open Event History
        </Link>
      </div>
      {events.length === 0 ? (
        <p className="py-8 text-center text-sm text-base-content/50">No Events received yet.</p>
      ) : (
        <DataTable columns={columns} rows={events} rowKey={(e) => e.event_id} pageSize={10} maxHeightClass="max-h-[480px]" />
      )}
    </div>
  );
}
