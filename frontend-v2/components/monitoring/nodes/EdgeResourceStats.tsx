import {
  formatBytesGB,
  formatPercent,
  formatUptime,
  loadTone,
  temperatureTone,
  type EdgeResources,
} from "@/lib/edgeResources";

const PROGRESS = { success: "progress-success", warning: "progress-warning", error: "progress-error" } as const;
const TEXT = { success: "text-success", warning: "text-warning", error: "text-error" } as const;

function Meter({ label, percent, value, title }: { label: string; percent: number; value: string; title?: string }) {
  const clamped = Math.min(100, Math.max(0, percent));
  return (
    <div className="grid grid-cols-[2.2rem_1fr_auto] items-center gap-1.5" title={title}>
      <span className="text-[10px] font-semibold text-base-content/60">{label}</span>
      <progress className={`progress h-1.5 ${PROGRESS[loadTone(clamped)]}`} value={clamped} max={100} />
      <span className="font-mono text-[10px] tabular-nums">{value}</span>
    </div>
  );
}

/** CPU / GPU / RAM / disk / temperature / uptime from the Edge's last heartbeat. */
export function EdgeResourceStats({ resources }: { resources: EdgeResources }) {
  const ramPercent =
    resources.ramTotalBytes && resources.ramUsedBytes !== undefined
      ? (resources.ramUsedBytes / resources.ramTotalBytes) * 100
      : undefined;
  return (
    <div className="flex flex-col gap-1 border-t border-base-300 px-2.5 py-2">
      {resources.cpuPercent !== undefined && (
        <Meter label="CPU" percent={resources.cpuPercent} value={formatPercent(resources.cpuPercent)} />
      )}
      {resources.gpuPercent !== undefined && (
        <Meter label="GPU" percent={resources.gpuPercent} value={formatPercent(resources.gpuPercent)} />
      )}
      {resources.vramTotalBytes !== undefined && resources.vramUsedBytes !== undefined && (
        <Meter
          label="VRAM"
          percent={(resources.vramUsedBytes / resources.vramTotalBytes) * 100}
          value={`${formatBytesGB(resources.vramUsedBytes)}/${formatBytesGB(resources.vramTotalBytes)} GB`}
        />
      )}
      {ramPercent !== undefined && (
        <Meter
          label={resources.ramIncludesCache ? "RAM*" : "RAM"}
          title={
            resources.ramIncludesCache
              ? "Hypervisor figure — includes the guest's page cache, so it reads higher than real use. Install node-exporter on this VM for real usage."
              : undefined
          }
          percent={ramPercent}
          value={`${formatBytesGB(resources.ramUsedBytes ?? 0)}/${formatBytesGB(resources.ramTotalBytes ?? 0)} GB`}
        />
      )}
      {resources.diskUsedPercent !== undefined && (
        <Meter label="Disk" percent={resources.diskUsedPercent} value={formatPercent(resources.diskUsedPercent)} />
      )}
      <div className="flex items-center justify-between text-[10px] text-base-content/60">
        {resources.temperatureC !== undefined ? (
          <span>
            Temp{" "}
            <span className={`font-mono font-semibold tabular-nums ${TEXT[temperatureTone(resources.temperatureC)]}`}>
              {resources.temperatureC.toFixed(0)}°C
            </span>
          </span>
        ) : (
          <span />
        )}
        {resources.uptimeSec !== undefined && resources.uptimeSec > 0 && (
          <span>
            Up <span className="font-mono tabular-nums">{formatUptime(resources.uptimeSec)}</span>
          </span>
        )}
      </div>
    </div>
  );
}
