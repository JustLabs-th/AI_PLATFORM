"use client";

import { LandPlot } from "lucide-react";
import { assetIcon } from "@/components/monitoring/assetIcon";
import type { AssetType } from "@/lib/monitoringDiagram";
import type { SummaryRow } from "@/lib/monitoringSummary";

/** Sticker-style card: how many nodes of each type are on the diagram, and how the live ones are doing. */
export function DiagramSummary({ rows }: { rows: SummaryRow[] }) {
  if (rows.length === 0) return null;
  const total = rows.reduce((sum, r) => sum + r.count, 0);
  return (
    <div className="w-56 rounded-box border border-base-300 bg-base-100/95 p-3 shadow-lg backdrop-blur">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-xs font-bold uppercase tracking-wide text-base-content/60">Summary</p>
        <span className="badge badge-ghost badge-sm font-mono tabular-nums">{total} nodes</span>
      </div>
      <ul className="flex flex-col gap-1">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-2 text-xs">
            <span className="text-secondary">
              {r.key === "zone" ? <LandPlot size={14} /> : assetIcon(r.key as AssetType, 14)}
            </span>
            <span className="min-w-0 flex-1 truncate">{r.label}</span>
            {r.up > 0 && (
              <span className="flex items-center gap-0.5 font-mono tabular-nums text-success" title="Online">
                <span className="h-1.5 w-1.5 rounded-full bg-success" />
                {r.up}
              </span>
            )}
            {r.warn > 0 && (
              <span className="flex items-center gap-0.5 font-mono tabular-nums text-warning" title="Degraded">
                <span className="h-1.5 w-1.5 rounded-full bg-warning" />
                {r.warn}
              </span>
            )}
            {r.down > 0 && (
              <span className="flex items-center gap-0.5 font-mono tabular-nums text-error" title="Offline">
                <span className="h-1.5 w-1.5 rounded-full bg-error" />
                {r.down}
              </span>
            )}
            <span className="w-6 text-right font-mono font-semibold tabular-nums">{r.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
