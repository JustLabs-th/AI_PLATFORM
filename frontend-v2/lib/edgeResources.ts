/**
 * Edge resource health from the heartbeat (`last_heartbeat_meta.resources`,
 * written by edge-agent `edge_health.go`). Pure, no browser imports.
 */
import { decodeMetrics } from "./metrics";

export interface EdgeResources {
  cpuPercent?: number;
  gpuPercent?: number;
  ramUsedBytes?: number;
  ramTotalBytes?: number;
  /** RAM "used" counts page cache (a hypervisor's view of a guest) — label it so. */
  ramIncludesCache?: boolean;
  diskUsedPercent?: number;
  /** GPU memory (GPU workers). */
  vramUsedBytes?: number;
  vramTotalBytes?: number;
  temperatureC?: number;
  uptimeSec?: number;
}

function num(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
}

/**
 * `meta` arrives as an object or as base64 JSON (the backend stores it as
 * bytes). Returns null when there is no usable data — including an Edge that
 * reports every value as 0 (an agent that cannot read host stats).
 */
export function parseEdgeResources(meta: unknown): EdgeResources | null {
  const resources = decodeMetrics(decodeMetrics(meta)?.resources);
  if (!resources) return null;
  const ramTotal = num(resources.ram_total_bytes);
  const out: EdgeResources = {
    cpuPercent: num(resources.cpu_percent),
    gpuPercent: num(resources.gpu_percent),
    ramUsedBytes: num(resources.ram_used_bytes),
    ramTotalBytes: ramTotal && ramTotal > 0 ? ramTotal : undefined,
    diskUsedPercent: num(resources.disk_used_percent),
    temperatureC: num(resources.temperature_c) || undefined,
    uptimeSec: num(resources.uptime_sec),
  };
  const hasData = Boolean(out.ramTotalBytes || out.cpuPercent || out.uptimeSec || out.diskUsedPercent);
  return hasData ? out : null;
}

/** Whole percent, or one decimal below 10 % so a near-idle host doesn't read "0%". */
export function formatPercent(value: number): string {
  return value < 10 ? `${value.toFixed(1)}%` : `${Math.round(value)}%`;
}

export function formatBytesGB(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(1);
}

export function formatUptime(sec: number): string {
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  if (days > 0) return `${days}d ${hours}h`;
  const minutes = Math.floor((sec % 3600) / 60);
  return `${hours}h ${minutes}m`;
}

/** daisyUI progress color for a utilization percentage. */
export function loadTone(percent: number): "success" | "warning" | "error" {
  if (percent >= 90) return "error";
  if (percent >= 75) return "warning";
  return "success";
}

/** Jetson-class boards throttle in the high 80s °C. */
export function temperatureTone(celsius: number): "success" | "warning" | "error" {
  if (celsius >= 90) return "error";
  if (celsius >= 80) return "warning";
  return "success";
}
