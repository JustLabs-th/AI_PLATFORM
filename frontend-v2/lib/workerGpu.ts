/**
 * Worker GPU readings (ai-service `/v1/system/device-info`, sent by each
 * worker's heartbeat via nvidia-smi). Pure, no browser imports.
 */

export interface GpuReading {
  index: number;
  name: string;
  utilization_pct?: number;
  memory_used_mb?: number;
  memory_total_mb?: number;
  temperature_c?: number;
  power_w?: number;
  power_limit_w?: number;
  fan_pct?: number;
}

export interface WorkerDeviceInfo {
  worker_id: string;
  device?: string;
  gpu_name?: string | null;
  gpu_count?: number;
  torch_version?: string;
  base_model?: string;
  gpus?: GpuReading[];
  updated_at?: string;
}

function finite(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/** Validate the untrusted device-info list and index it by worker id. */
export function indexDeviceInfo(raw: unknown): Record<string, WorkerDeviceInfo> {
  const out: Record<string, WorkerDeviceInfo> = {};
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const d = item as Record<string, unknown>;
    if (typeof d.worker_id !== "string" || !d.worker_id) continue;
    const gpus = Array.isArray(d.gpus)
      ? d.gpus.flatMap((g): GpuReading[] => {
          if (!g || typeof g !== "object") return [];
          const r = g as Record<string, unknown>;
          const index = finite(r.index);
          if (index === undefined) return [];
          return [
            {
              index,
              name: typeof r.name === "string" ? r.name : `GPU ${index}`,
              utilization_pct: finite(r.utilization_pct),
              memory_used_mb: finite(r.memory_used_mb),
              memory_total_mb: finite(r.memory_total_mb),
              temperature_c: finite(r.temperature_c),
              power_w: finite(r.power_w),
              power_limit_w: finite(r.power_limit_w),
              fan_pct: finite(r.fan_pct),
            },
          ];
        })
      : [];
    out[d.worker_id] = {
      worker_id: d.worker_id,
      device: typeof d.device === "string" ? d.device : undefined,
      gpu_name: typeof d.gpu_name === "string" ? d.gpu_name : null,
      base_model: typeof d.base_model === "string" ? d.base_model : undefined,
      gpus,
      updated_at: typeof d.updated_at === "string" ? d.updated_at : undefined,
    };
  }
  return out;
}

export function vramPercent(g: GpuReading): number | undefined {
  if (g.memory_used_mb === undefined || !g.memory_total_mb) return undefined;
  return (g.memory_used_mb / g.memory_total_mb) * 100;
}

export function formatVram(g: GpuReading): string {
  if (g.memory_used_mb === undefined || !g.memory_total_mb) return "—";
  return `${(g.memory_used_mb / 1024).toFixed(1)}/${(g.memory_total_mb / 1024).toFixed(1)} GB`;
}

export function formatPower(g: GpuReading): string {
  if (g.power_w === undefined) return "—";
  return g.power_limit_w ? `${Math.round(g.power_w)}/${Math.round(g.power_limit_w)} W` : `${Math.round(g.power_w)} W`;
}

/** Discrete GPUs throttle around 83–90 °C. */
export function gpuTempTone(c: number): "success" | "warning" | "error" {
  if (c >= 88) return "error";
  if (c >= 80) return "warning";
  return "success";
}
