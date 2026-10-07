"use client";

import { RefreshCw, Server } from "lucide-react";
import { AdminGuard } from "@/components/auth/AdminGuard";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { GpuStats } from "@/components/workers/GpuStats";
import { heartbeatText, isWorkerConnected, useWorkerMonitor, type Worker } from "@/hooks/useWorkerMonitor";

export default function WorkerMonitorPage() {
  const { workers, devices, loading, refreshing, error, referenceNow, counts, refresh } = useWorkerMonitor();

  const cards = [
    { label: "Registered", value: counts.total },
    { label: "Connected", value: counts.connected, tone: "text-success" },
    { label: "Busy", value: counts.busy, tone: "text-warning" },
    { label: "Offline", value: counts.offline, tone: "text-base-content/50" },
  ];

  const columns: DataTableColumn<Worker>[] = [
    {
      key: "worker",
      header: "Worker",
      render: (worker) => {
        const connected = isWorkerConnected(worker, referenceNow);
        return (
          <div className="flex items-center gap-2">
            <span className={`h-2 w-2 shrink-0 rounded-full ${connected ? "bg-success" : "bg-base-content/25"}`} />
            <span className="font-mono font-medium">{worker.worker_key}</span>
          </div>
        );
      },
    },
    { key: "type", header: "Type", render: (worker) => worker.worker_type },
    {
      key: "status",
      header: "Status",
      render: (worker) => {
        const connected = isWorkerConnected(worker, referenceNow);
        const label = connected ? worker.status : "offline";
        return (
          <span
            className={`badge badge-sm ${
              label === "busy" ? "badge-warning" : connected ? "badge-success" : "badge-ghost"
            }`}
          >
            {label}
          </span>
        );
      },
    },
    {
      key: "gpu",
      header: "GPU",
      render: (worker) => (
        <GpuStats gpus={devices[worker.id]?.gpus ?? []} stale={!isWorkerConnected(worker, referenceNow)} />
      ),
    },
    {
      key: "heartbeat",
      header: "Last heartbeat",
      className: "font-mono text-xs text-base-content/60",
      render: (worker) => (
        <span title={worker.last_heartbeat ? new Date(worker.last_heartbeat).toLocaleString() : undefined}>
          {heartbeatText(worker.last_heartbeat)}
        </span>
      ),
    },
  ];

  return (
    <AdminGuard>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 overflow-y-auto p-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-semibold">
              <Server size={18} className="text-primary" />
              Worker Monitor
            </h1>
            <p className="text-sm text-base-content/60">
              Training workers currently connected to the platform. Status refreshes every 10 seconds; GPU
              readings come with each worker heartbeat (every 30 seconds).
            </p>
          </div>
          <button type="button" onClick={refresh} disabled={refreshing} className="btn btn-outline btn-sm">
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>

        <div className="stats stats-vertical sm:stats-horizontal border border-base-300 bg-base-100">
          {cards.map((card) => (
            <div key={card.label} className="stat">
              <div className="stat-title">{card.label}</div>
              <div className={`stat-value ${card.tone ?? ""}`}>{card.value}</div>
            </div>
          ))}
        </div>

        {error && (
          <div role="alert" className="alert alert-error">
            <span className="text-sm">{error}</span>
          </div>
        )}

        <DataTable
          columns={columns}
          rows={workers}
          rowKey={(w) => w.id}
          loading={loading}
          emptyMessage="No workers have registered yet."
        />
      </main>
    </AdminGuard>
  );
}
