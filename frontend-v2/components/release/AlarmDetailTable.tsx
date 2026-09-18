"use client";

import { useMemo } from "react";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { buildMockAlarmDetails, type AlarmDetailRecord } from "@/lib/releaseMock";

function severityBadgeClass(sev: AlarmDetailRecord["severity"]): string {
  if (sev === "Critical") return "badge-error";
  if (sev === "Warning") return "badge-warning";
  return "badge-info";
}

function statusBadgeClass(status: AlarmDetailRecord["status"]): string {
  if (status === "Resolved") return "badge-success";
  if (status === "In Progress") return "badge-warning";
  return "badge-error";
}

const columns: DataTableColumn<AlarmDetailRecord>[] = [
  { key: "id", header: "#", render: (row) => row.id },
  {
    key: "datetime",
    header: "Date / Time",
    className: "whitespace-nowrap font-mono text-xs",
    render: (row) =>
      `${row.datetime.toLocaleDateString("en-US", { day: "2-digit", month: "short", year: "numeric" })} ${row.datetime.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`,
  },
  { key: "line", header: "Production Line", render: (row) => row.line },
  { key: "station", header: "Station (Shop Floor)", render: (row) => row.station },
  { key: "aiModel", header: "AI Model", render: (row) => row.aiModel },
  {
    key: "severity",
    header: "Severity",
    render: (row) => <span className={`badge badge-sm ${severityBadgeClass(row.severity)}`}>{row.severity}</span>,
  },
  {
    key: "detail",
    header: "Detail",
    className: "max-w-64 truncate",
    render: (row) => <span title={row.detail}>{row.detail}</span>,
  },
  {
    key: "status",
    header: "Status",
    render: (row) => <span className={`badge badge-sm ${statusBadgeClass(row.status)}`}>{row.status}</span>,
  },
];

export function AlarmDetailTable() {
  const records = useMemo(() => buildMockAlarmDetails(20260721, 47), []);

  return (
    <DataTable
      columns={columns}
      rows={records}
      rowKey={(row) => String(row.id)}
      pageSize={10}
      maxHeightClass="max-h-[480px]"
    />
  );
}
