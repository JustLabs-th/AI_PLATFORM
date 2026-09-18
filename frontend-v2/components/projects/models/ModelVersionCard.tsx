"use client";

import { Boxes } from "lucide-react";
import { decodeMetrics, formatMetricValue, type ModelVersion } from "@/lib/modelsApi";

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return iso;
  }
}

// Show the handful of metrics operators actually read, in a stable order.
const METRIC_ORDER = ["mAP50", "mAP50-95", "map50", "map", "precision", "recall", "fitness"];

function pickMetrics(m: Record<string, unknown>): [string, unknown][] {
  const entries = Object.entries(m).filter(([, v]) => typeof v === "number" || typeof v === "string");
  entries.sort((a, b) => {
    const ia = METRIC_ORDER.indexOf(a[0]);
    const ib = METRIC_ORDER.indexOf(b[0]);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  return entries.slice(0, 6);
}

export function ModelVersionCard({ version }: { version: ModelVersion }) {
  const metrics = decodeMetrics(version.metrics);
  const shown = metrics ? pickMetrics(metrics) : [];

  return (
    <div className="flex flex-col rounded-box border border-base-300 bg-base-100 p-4 transition-colors hover:border-primary/40">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-field bg-primary/10 text-primary">
            <Boxes size={15} />
          </span>
          <span className="truncate text-sm font-semibold">{version.name || `v${version.version_num}`}</span>
        </div>
        <span
          className={`badge badge-sm shrink-0 ${
            version.is_pretrained ? "badge-ghost" : "badge-success"
          }`}
        >
          {version.is_pretrained ? "Pretrained" : "Trained"}
        </span>
      </div>

      <p className="mb-3 text-xs text-base-content/50">
        Version {version.version_num} · {formatDate(version.created_at)}
        {version.task_type ? ` · ${version.task_type}` : ""}
      </p>

      {shown.length > 0 ? (
        <div className="grid grid-cols-3 gap-1.5">
          {shown.map(([k, v]) => (
            <div key={k} className="rounded-field bg-base-200 px-2 py-1.5">
              <p className="truncate font-mono text-[0.6rem] tracking-wide text-base-content/45 uppercase">
                {k}
              </p>
              <p className="font-mono text-xs tabular-nums">{formatMetricValue(v)}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-base-content/35">No metrics reported</p>
      )}
    </div>
  );
}
