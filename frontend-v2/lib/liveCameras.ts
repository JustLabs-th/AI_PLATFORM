/**
 * Live widgets on a dashboard (frontend side of ai-service `dashboard_edge_cameras.go`). A dashboard is a template
 * shown on many Edges, so a Live widget can name "the Nth camera of each Edge" (`camera_slot`) instead of one
 * camera_key that only one Edge has. The backend turns the slot into that Edge's real camera before the Edge pulls
 * the dashboard. "Camera N" means the Edge's enabled cameras in natural name order, the order used here and there.
 */
import type { DashboardWidget } from "./dashboardsApi";

export const MAX_CAMERA_SLOT = 64;

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= "0" && c <= "9";

/** cam2 < cam10, case ignored: the same rule as the backend's naturalLess. */
function naturalLess(a: string, b: string): boolean {
  a = a.toLowerCase();
  b = b.toLowerCase();
  while (a !== "" && b !== "") {
    if (isDigit(a[0]) && isDigit(b[0])) {
      let i = 0;
      let j = 0;
      while (i < a.length && isDigit(a[i])) i++;
      while (j < b.length && isDigit(b[j])) j++;
      const na = a.slice(0, i).replace(/^0+/, "");
      const nb = b.slice(0, j).replace(/^0+/, "");
      if (na.length !== nb.length) return na.length < nb.length;
      if (na !== nb) return na < nb;
      a = a.slice(i);
      b = b.slice(j);
      continue;
    }
    if (a[0] !== b[0]) return a[0] < b[0];
    a = a.slice(1);
    b = b.slice(1);
  }
  return a.length < b.length;
}

export function naturalCompare(a: string, b: string): number {
  if (naturalLess(a, b)) return -1;
  if (naturalLess(b, a)) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

interface EdgeWithCameraList {
  id?: string;
  cameras?: { camera_key: string; enabled?: boolean }[];
}

/** An Edge's cameras as "camera N" numbers them: enabled ones, once each, in natural order. */
export function edgeCameraKeys(edge: EdgeWithCameraList): string[] {
  const keys = new Set<string>();
  for (const camera of edge.cameras ?? []) {
    if (camera.enabled !== false && camera.camera_key) keys.add(camera.camera_key);
  }
  return [...keys].sort(naturalCompare);
}

/** How many "camera N" choices to offer: the most cameras any Edge of the project has (at least 1). */
export function cameraSlotCount(edges: EdgeWithCameraList[]): number {
  return Math.min(MAX_CAMERA_SLOT, Math.max(1, ...edges.map((edge) => edgeCameraKeys(edge).length)));
}

/** The slot a camera holds on the first Edge that has it; null when no Edge has it. */
export function slotOfCamera(edges: EdgeWithCameraList[], cameraKey: string): number | null {
  for (const edge of edges) {
    const index = edgeCameraKeys(edge).indexOf(cameraKey);
    if (index >= 0) return index + 1;
  }
  return null;
}

/** What a Live widget shows: its own camera, or the slot it takes on each Edge. */
export function liveCameraLabel(widget: Pick<DashboardWidget, "camera_key" | "camera_slot">): string {
  if (widget.camera_slot) return `Camera ${widget.camera_slot} of each Edge`;
  return widget.camera_key || "—";
}

/**
 * Turns Live widgets that name one camera into widgets that take the same position on every Edge. A camera that
 * no Edge reports cannot be placed and is left as it is; its key is returned so it can be told to the author.
 */
export function makeLiveWidgetsAuto(
  widgets: DashboardWidget[],
  edges: EdgeWithCameraList[]
): { widgets: DashboardWidget[]; converted: number; unresolved: string[] } {
  let converted = 0;
  const unresolved: string[] = [];
  const next = widgets.map((widget) => {
    if (widget.type !== "live" || widget.camera_slot || !widget.camera_key) return widget;
    const slot = slotOfCamera(edges, widget.camera_key);
    if (slot === null) {
      unresolved.push(widget.camera_key);
      return widget;
    }
    converted += 1;
    const { camera_key: _dropped, ...rest } = widget;
    void _dropped;
    return { ...rest, camera_slot: slot };
  });
  return { widgets: next, converted, unresolved };
}

/** One Live widget per camera position, for a dashboard that should show every camera of each Edge. */
export function liveWidgetsForEveryCamera(count: number, newId: () => string): DashboardWidget[] {
  return Array.from({ length: Math.max(0, Math.min(count, MAX_CAMERA_SLOT)) }, (_, i) => ({
    id: newId(),
    type: "live" as const,
    title: `Camera ${i + 1}`,
    measure: "count" as const,
    camera_slot: i + 1,
    live_mode: "ai" as const,
    width: 4 as const,
  }));
}
