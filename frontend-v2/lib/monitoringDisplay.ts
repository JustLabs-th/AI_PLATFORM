/**
 * Turns saved diagram nodes into what the canvas renders: live status,
 * resource numbers, stacking and edit flags. Pure, and cached per node so a
 * drag (which changes one node) hands React Flow the same objects for every
 * other node - otherwise every node re-renders on every mouse move.
 */
import type { Node } from "@xyflow/react";
import { parseEdgeResources } from "./edgeResources";
import type { RegistryEdge } from "./edgeRegistryApi";
import { hostKey, hostLiveStatus, hostResources } from "./hostMetrics";
import type { HostMetrics } from "./hostsApi";
import { cameraLiveStatus, type EditorMode } from "./monitoringDiagram";
import { workerLiveStatus, workerResources } from "./monitoringSummary";
import { layerOf } from "./monitoringZones";
import type { WorkerDeviceInfo } from "./workerGpu";
import type { Worker } from "./workersApi";

type DiagramNode = Node<Record<string, unknown>>;

/** Everything a node's display depends on besides the node itself. Keep it memoized. */
export interface DisplayContext {
  mode: EditorMode;
  fleet: RegistryEdge[];
  cameras: { camera: NonNullable<RegistryEdge["cameras"]>[number]; edge: RegistryEdge }[];
  hosts: HostMetrics[];
  hostsConfigured: boolean;
  hostsError: string;
  workers: Worker[];
  workerDevices: Record<string, WorkerDeviceInfo>;
  loadedAt: number;
}

function liveData(node: DiagramNode, ctx: DisplayContext): Record<string, unknown> {
  if (node.type !== "asset") return node.data;
  const assetType = String(node.data.assetType);
  const resourceId = String(node.data.resourceId || "");
  if (assetType === "edge") {
    const resource = ctx.fleet.find((e) => e.id === resourceId);
    return {
      ...node.data,
      liveStatus: resource?.status,
      label: resource ? resource.name : node.data.label,
      // Stale numbers from an offline Edge would read as live; show them only while online.
      resources: resource?.status === "online" ? parseEdgeResources(resource.last_heartbeat_meta) : null,
    };
  }
  if (assetType === "camera") {
    const match = ctx.cameras.find(({ camera }) => camera.id === resourceId);
    return {
      ...node.data,
      liveStatus: cameraLiveStatus(match?.camera, match?.edge.status),
      label: match ? match.camera.camera_key : node.data.label,
    };
  }
  if (assetType === "worker") {
    const worker = ctx.workers.find((w) => w.id === resourceId);
    return {
      ...node.data,
      liveStatus: workerLiveStatus(worker, ctx.loadedAt),
      label: worker ? worker.worker_key : node.data.label,
      resources: workerResources(worker, ctx.workerDevices[resourceId], ctx.loadedAt),
    };
  }
  if (node.data.hostKey) {
    const host = ctx.hosts.find((h) => hostKey(h) === node.data.hostKey);
    // No source (not configured / unreachable) is not the same as "this VM is gone".
    const hasSource = ctx.hostsConfigured && !ctx.hostsError;
    const liveStatus = !hasSource ? "no metrics" : host ? hostLiveStatus(host) : "not found";
    return { ...node.data, liveStatus, resources: hasSource ? hostResources(host) : null };
  }
  return node.data;
}

export function deriveDisplayNode(node: DiagramNode, ctx: DisplayContext): DiagramNode {
  return {
    ...node,
    zIndex: layerOf(node),
    draggable: ctx.mode === "edit",
    selectable: ctx.mode === "edit",
    data: { ...liveData(node, ctx), editorMode: ctx.mode },
  };
}

const cache = new WeakMap<DiagramNode, { ctx: DisplayContext; out: DiagramNode }>();

/** Same output object for a node as long as neither the node nor the context changed. */
export function deriveDisplayNodes(nodes: readonly DiagramNode[], ctx: DisplayContext): DiagramNode[] {
  return nodes.map((node) => {
    const hit = cache.get(node);
    if (hit && hit.ctx === ctx) return hit.out;
    const out = deriveDisplayNode(node, ctx);
    cache.set(node, { ctx, out });
    return out;
  });
}
