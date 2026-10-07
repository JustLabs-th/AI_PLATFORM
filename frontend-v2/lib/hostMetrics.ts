/**
 * Mapping between diagram nodes and Proxmox hosts — pure, no browser imports.
 */
import type { EdgeResources } from "./edgeResources";

interface HostLike {
  kind: string;
  vmid?: number;
  name: string;
  status: string;
  cpu_percent: number;
  mem_used_bytes: number;
  mem_total_bytes: number;
  mem_excludes_cache?: boolean;
  disk_used_bytes?: number;
  disk_total_bytes?: number;
  uptime_sec: number;
}

/**
 * Stable id stored on a diagram node: VMs by VMID (names can repeat), the
 * hypervisor and bare-metal servers by name.
 */
export function hostKey(host: Pick<HostLike, "kind" | "vmid" | "name">): string {
  if (host.kind === "vm") return `vm:${host.vmid}`;
  if (host.kind === "server") return `server:${host.name}`;
  return `node:${host.name}`;
}

export function hostOptionLabel(host: Pick<HostLike, "kind" | "vmid" | "name">): string {
  if (host.kind === "vm") return `${host.name} (VM ${host.vmid})`;
  if (host.kind === "server") return `${host.name} (server)`;
  return `${host.name} (Proxmox host)`;
}

/** Proxmox status → the diagram's status vocabulary (see statusColor). */
export function hostLiveStatus(host: Pick<HostLike, "status"> | undefined): string | undefined {
  if (!host) return undefined;
  const s = host.status.toLowerCase();
  if (s === "running" || s === "online") return "online";
  if (s === "stopped" || s === "offline") return "offline";
  return s || undefined;
}

/** Same shape the Edge resource bars use; numbers only while the host is up. */
export function hostResources(host: HostLike | undefined): EdgeResources | null {
  if (!host || hostLiveStatus(host) !== "online") return null;
  const disk =
    host.disk_total_bytes && host.disk_used_bytes !== undefined
      ? (host.disk_used_bytes / host.disk_total_bytes) * 100
      : undefined;
  return {
    cpuPercent: host.cpu_percent,
    ramUsedBytes: host.mem_used_bytes,
    ramTotalBytes: host.mem_total_bytes > 0 ? host.mem_total_bytes : undefined,
    // A VM without node-exporter falls back to Proxmox's figure, which counts page cache.
    ramIncludesCache: host.kind === "vm" && !host.mem_excludes_cache,
    diskUsedPercent: disk,
    uptimeSec: host.uptime_sec,
  };
}
