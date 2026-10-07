"use client";

import { loadTone } from "@/lib/edgeResources";
import { formatPower, formatVram, gpuTempTone, vramPercent, type GpuReading } from "@/lib/workerGpu";

const PROGRESS = { success: "progress-success", warning: "progress-warning", error: "progress-error" } as const;
const TEXT = { success: "text-success", warning: "text-warning", error: "text-error" } as const;

function Bar({ label, percent, value }: { label: string; percent?: number; value: string }) {
  const p = percent === undefined ? undefined : Math.min(100, Math.max(0, percent));
  return (
    <div className="grid grid-cols-[2.6rem_1fr_auto] items-center gap-1.5 text-[11px]">
      <span className="text-base-content/60">{label}</span>
      {p === undefined ? (
        <span className="h-1.5 rounded-full bg-base-200" />
      ) : (
        <progress className={`progress h-1.5 ${PROGRESS[loadTone(p)]}`} value={p} max={100} />
      )}
      <span className="font-mono tabular-nums">{value}</span>
    </div>
  );
}

/** Live readings of a worker's GPUs, as of its last heartbeat. */
export function GpuStats({ gpus, stale }: { gpus: GpuReading[]; stale: boolean }) {
  if (gpus.length === 0) return <span className="text-xs text-base-content/40">No GPU reading</span>;
  return (
    <div className={`flex min-w-56 flex-col gap-2 ${stale ? "opacity-50" : ""}`} title={stale ? "Last reading — worker offline" : undefined}>
      {gpus.map((g) => (
        <div key={g.index} className="flex flex-col gap-0.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate font-medium">{g.name}</span>
            {g.temperature_c !== undefined && (
              <span className={`font-mono font-semibold tabular-nums ${TEXT[gpuTempTone(g.temperature_c)]}`}>
                {Math.round(g.temperature_c)}°C
              </span>
            )}
          </div>
          <Bar
            label="Load"
            percent={g.utilization_pct}
            value={g.utilization_pct === undefined ? "—" : `${Math.round(g.utilization_pct)}%`}
          />
          <Bar label="VRAM" percent={vramPercent(g)} value={formatVram(g)} />
          <div className="flex justify-between text-[11px] text-base-content/60">
            <span>
              Power <span className="font-mono tabular-nums text-base-content">{formatPower(g)}</span>
            </span>
            {g.fan_pct !== undefined && (
              <span>
                Fan <span className="font-mono tabular-nums text-base-content">{Math.round(g.fan_pct)}%</span>
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
