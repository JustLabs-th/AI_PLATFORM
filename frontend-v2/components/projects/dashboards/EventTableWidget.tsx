"use client";

import { useEffect, useState } from "react";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { listEventEvidence, listEvents, type EventEvidence, type WorkflowEvent } from "@/lib/eventsApi";
import {
  DEFAULT_TABLE_COLUMNS,
  DEFAULT_TABLE_ROWS,
  tableColumnLabel,
  type DashboardWidget,
} from "@/lib/dashboardsApi";
import { EVIDENCE_LABEL, EvidenceCell } from "./EvidenceCell";

/** Value at a payload path ("payload.a.b"), or a built-in column. */
function columnValue(event: WorkflowEvent, column: string): unknown {
  if (column === "edge") return event.edge_name || event.edge_key;
  if (column === "camera_key") return event.payload?.camera_key;
  let value: unknown = event.payload;
  for (const part of column.replace(/^payload\./, "").split(".")) {
    if (value === null || typeof value !== "object") return undefined;
    value = (value as Record<string, unknown>)[part];
  }
  return value;
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null || value === "") return "—";
  if (typeof value === "object") {
    const text = JSON.stringify(value);
    return text.length > 80 ? `${text.slice(0, 77)}…` : text;
  }
  return String(value);
}

/** table widget: recent Events with chosen payload columns and evidence. */
export function EventTableWidget({ projectKey, widget }: { projectKey: string; widget: DashboardWidget }) {
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [evidence, setEvidence] = useState<Record<string, EventEvidence[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const kinds = widget.evidence ?? [];

  useEffect(() => {
    let active = true;
    // microtask-deferred (react-hooks/set-state-in-effect) — house pattern.
    Promise.resolve().then(async () => {
      if (!active) return;
      setLoading(true);
      setError("");
      try {
        const res = await listEvents(projectKey, {
          eventType: widget.event_type,
          limit: widget.rows ?? DEFAULT_TABLE_ROWS,
          offset: 0,
        });
        if (!active) return;
        setEvents(res.events);
        if ((widget.evidence ?? []).length > 0) {
          const lists = await Promise.all(
            res.events.map((ev) => listEventEvidence(projectKey, ev.event_id).catch(() => [] as EventEvidence[]))
          );
          if (active) setEvidence(Object.fromEntries(res.events.map((ev, i) => [ev.event_id, lists[i]])));
        }
      } catch (cause) {
        if (!active) return;
        setEvents([]);
        setError(cause instanceof Error ? cause.message : "Failed to load events");
      } finally {
        if (active) setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [projectKey, widget]);

  if (error) {
    return (
      <p role="alert" className="py-6 text-center text-sm text-error">
        {error}
      </p>
    );
  }

  const columns: DataTableColumn<WorkflowEvent>[] = [
    {
      key: "occurred_at",
      header: "Time",
      className: "whitespace-nowrap font-mono text-xs tabular-nums",
      render: (ev) => new Date(ev.occurred_at).toLocaleString(),
    },
    ...(widget.columns ?? DEFAULT_TABLE_COLUMNS).map((column) => ({
      key: column,
      header: tableColumnLabel(column),
      className: "max-w-56 truncate",
      render: (ev: WorkflowEvent) => formatValue(columnValue(ev, column)),
    })),
    ...kinds.map((kind) => ({
      key: `evidence:${kind}`,
      header: EVIDENCE_LABEL[kind],
      render: (ev: WorkflowEvent) => (
        <EvidenceCell kind={kind} item={evidence[ev.event_id]?.find((item) => item.kind === kind)} />
      ),
    })),
  ];

  return (
    <DataTable
      columns={columns}
      rows={events}
      rowKey={(ev) => ev.event_id}
      loading={loading}
      emptyMessage="No matching Events."
      maxHeightClass="max-h-96"
    />
  );
}
