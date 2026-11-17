import type { Edge, Node } from "@xyflow/react";

// Ported from frontend/app/index/monitoring/page.tsx — the network-topology
// "Big Picture" editor. Confirmed still the live design (not deprecated like
// the old Workflow canvas) via `git log` before porting this time.
export type EditorMode = "edit" | "monitor";
export type AssetType =
  | "server"
  | "switch"
  | "hub"
  | "ups"
  | "access_point"
  | "gateway"
  | "edge"
  | "camera"
  | "worker"
  | "agent"
  | "custom";
export type DiagramNode = Node<Record<string, unknown>>;

export interface SavedDiagram {
  nodes: DiagramNode[];
  edges: Edge[];
}

export const STORAGE_KEY = "tianyan-v2-project-monitoring-big-picture-v1";
// v2 reads (and migrates away from) the same key the production frontend
// wrote, so a diagram drawn there isn't lost switching frontends pre-cutover.
const LEGACY_STORAGE_KEY = "tianyan-project-monitoring-big-picture-v1";

export const assetCatalog: Array<{ type: AssetType; label: string }> = [
  { type: "server", label: "Server" },
  { type: "switch", label: "Switch" },
  { type: "hub", label: "Hub" },
  { type: "ups", label: "UPS" },
  { type: "access_point", label: "Access Point" },
  { type: "gateway", label: "Gateway" },
  { type: "edge", label: "Edge" },
  { type: "camera", label: "Camera" },
  { type: "worker", label: "GPU Worker" },
  { type: "agent", label: "Agent" },
  { type: "custom", label: "Custom" },
];

/** CSS custom properties, not literal hex — resolves against whichever daisyUI theme is active. */
// Camera statuses come from the Edge heartbeat (edge-agent camera.go):
// streaming (frames flowing) / connected (RTSP port reachable) are healthy;
// connecting / reconnecting / stalled are transient trouble; no_signal is down.
// "configured" (GigE known but not yet verified) stays neutral.
export type StatusTone = "up" | "warn" | "down" | "unknown";

/** Worker statuses: idle (online, nothing to do) and busy (training) are both healthy. */
export function statusTone(status?: unknown): StatusTone {
  const value = String(status || "").toLowerCase();
  if (["online", "connected", "streaming", "idle", "busy"].includes(value)) return "up";
  if (["degraded", "warning", "connecting", "reconnecting", "stalled"].includes(value)) return "warn";
  if (["offline", "disabled", "no_signal"].includes(value)) return "down";
  return "unknown";
}

const TONE_COLOR: Record<StatusTone, string> = {
  up: "var(--color-success)",
  warn: "var(--color-warning)",
  down: "var(--color-error)",
  unknown: "var(--color-base-content)",
};

export function statusColor(status?: unknown): string {
  return TONE_COLOR[statusTone(status)];
}

/**
 * Status to show for a camera node. A camera's stored status is only as fresh
 * as its Edge's last heartbeat, so an offline Edge makes its cameras offline
 * rather than showing whatever they last reported.
 */
export function cameraLiveStatus(
  camera: { enabled: boolean; status?: string } | undefined,
  edgeStatus: string | undefined
): string | undefined {
  if (!camera) return undefined;
  if (!camera.enabled) return "disabled";
  if (String(edgeStatus || "").toLowerCase() !== "online") return "offline";
  return camera.status;
}

export function defaultEdgeData() {
  return {
    protocol: "ethernet",
    dataType: "telemetry",
    lineStyle: "smoothstep",
    linePattern: "solid",
    showLabel: true,
    animationType: "flow",
  };
}

export function readDiagram(): SavedDiagram {
  if (typeof window === "undefined") return { nodes: [], edges: [] };
  try {
    const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    if (saved && !localStorage.getItem(STORAGE_KEY)) {
      localStorage.setItem(STORAGE_KEY, saved);
    }
    const parsed = JSON.parse(saved || "{}");
    return {
      nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
      edges: Array.isArray(parsed.edges)
        ? parsed.edges.map((edge: Edge) => ({
            ...edge,
            type: "pipeline",
            animated: false,
            data: {
              ...defaultEdgeData(),
              lineStyle: edge.type === "pipeline" ? edge.data?.lineStyle || "smoothstep" : edge.type || "smoothstep",
              ...(edge.data || {}),
            },
          }))
        : [],
    };
  } catch {
    return { nodes: [], edges: [] };
  }
}

export function saveDiagram(diagram: SavedDiagram): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(diagram));
}

export function clearSavedDiagram(): void {
  localStorage.removeItem(STORAGE_KEY);
}
