import assert from "node:assert/strict";
import test from "node:test";
import { hostKey, hostLiveStatus, hostOptionLabel, hostResources } from "./hostMetrics";

// Shapes from the production cluster (2026-10-07).
const vm = {
  kind: "vm",
  vmid: 101,
  name: "jm-db-01",
  node: "jm-server",
  status: "running",
  cpu_percent: 0.3,
  cpu_count: 12,
  mem_used_bytes: 3395969024,
  mem_total_bytes: 8589934592,
  disk_used_bytes: 12 * 2 ** 30,
  disk_total_bytes: 93 * 2 ** 30,
  uptime_sec: 4053468,
};
const hypervisor = { ...vm, kind: "hypervisor", vmid: undefined, name: "jm-server", status: "online" };

test("keys: VMs by VMID (names can repeat), hypervisor by name", () => {
  assert.equal(hostKey(vm), "vm:101");
  assert.equal(hostKey(hypervisor), "node:jm-server");
  assert.equal(hostOptionLabel(vm), "jm-db-01 (VM 101)");
  assert.equal(hostOptionLabel(hypervisor), "jm-server (Proxmox host)");
});

test("Proxmox status maps to the diagram's online/offline", () => {
  assert.equal(hostLiveStatus(vm), "online");
  assert.equal(hostLiveStatus(hypervisor), "online");
  assert.equal(hostLiveStatus({ status: "stopped" }), "offline");
  assert.equal(hostLiveStatus({ status: "paused" }), "paused");
  assert.equal(hostLiveStatus(undefined), undefined);
});

test("resources for a running VM, disk as a percent", () => {
  const r = hostResources(vm);
  assert.equal(r?.cpuPercent, 0.3);
  assert.equal(r?.ramTotalBytes, 8589934592);
  assert.ok(Math.abs((r?.diskUsedPercent ?? 0) - (12 / 93) * 100) < 1e-9);
  assert.equal(r?.uptimeSec, 4053468);
});

test("no disk without a guest agent; no numbers for a stopped VM", () => {
  const noAgent = { ...vm, disk_used_bytes: undefined, disk_total_bytes: undefined };
  assert.equal(hostResources(noAgent)?.diskUsedPercent, undefined);
  assert.equal(hostResources({ ...vm, status: "stopped" }), null);
  assert.equal(hostResources(undefined), null);
});

test("bare-metal servers key by name; RAM marked as incl. cache only for VMs on Proxmox's figure", () => {
  const server = { ...vm, kind: "server", vmid: undefined, name: "worker-01", status: "online", mem_excludes_cache: true };
  assert.equal(hostKey(server), "server:worker-01");
  assert.equal(hostOptionLabel(server), "worker-01 (server)");
  assert.equal(hostResources(server)?.ramIncludesCache, false);
  assert.equal(hostResources(vm)?.ramIncludesCache, true);
  assert.equal(hostResources({ ...vm, mem_excludes_cache: true })?.ramIncludesCache, false);
});

