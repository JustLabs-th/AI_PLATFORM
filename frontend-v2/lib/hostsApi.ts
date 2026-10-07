import { aiFetch } from "@/lib/aiAuth";

/** One platform host from Proxmox — the hypervisor node or a VM (ai-service `domain.HostMetrics`). */
export interface HostMetrics {
  kind: "hypervisor" | "vm" | "server";
  vmid?: number;
  name: string;
  node: string;
  status: string;
  cpu_percent: number;
  cpu_count: number;
  mem_used_bytes: number;
  mem_total_bytes: number;
  /** True when memory used excludes page cache (node-exporter); false = Proxmox's figure. */
  mem_excludes_cache?: boolean;
  disk_used_bytes?: number;
  disk_total_bytes?: number;
  uptime_sec: number;
}

/** `configured: false` when the server has no Proxmox source (503) — not an error to show. */
export interface HostList {
  configured: boolean;
  hosts: HostMetrics[];
}

/** `GET /v1/admin/hosts` — system admins only. */
export async function listHosts(): Promise<HostList> {
  const res = await aiFetch("/admin/hosts");
  if (res.status === 503) return { configured: false, hosts: [] };
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to load host metrics");
  return { configured: true, hosts: Array.isArray(body?.data) ? (body.data as HostMetrics[]) : [] };
}
