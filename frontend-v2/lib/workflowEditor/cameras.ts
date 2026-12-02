/**
 * The Cameras node (ADR 012): one node for all of an Edge's cameras. The draft keeps this grouped form;
 * the backend expands it to one Camera node per enabled camera when a definition is validated or
 * published (ai-service `workflow_cameras.go`). The rules here mirror that code so the editor shows what
 * the backend will do: node keys are given to a camera the first time it is enabled, as the smallest free
 * "camera-N", and never change afterwards.
 */
import type { JsonMap } from "./types";

export interface CamerasSettings {
  fps: number;
  reconnect: boolean;
  transport: "tcp" | "udp";
  reconnect_delay_sec: number;
}

export const DEFAULT_CAMERAS_SETTINGS: CamerasSettings = {
  fps: 10,
  reconnect: true,
  transport: "tcp",
  reconnect_delay_sec: 3,
};

/** A camera as stored in the node: only what the backend reads. Zones are opaque here. */
export interface CameraEntry {
  camera_key: string;
  enabled: boolean;
  node_key?: string;
  zones?: unknown[];
}

/** The Edge's own record of a camera (heartbeat / registry). */
export interface EdgeCameraLike {
  id: string;
  camera_key: string;
  name?: string;
  status?: string;
  enabled?: boolean;
}

/** An entry together with what the Edge says about it. */
export interface CameraRow extends CameraEntry {
  /** The Edge camera's id (for a still frame); empty when the Edge no longer lists the camera. */
  edgeCameraId: string;
  name: string;
  status: string;
  /** False when the camera is in the node but the Edge no longer reports it. */
  onEdge: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function readSettings(raw: unknown): CamerasSettings {
  const s = isObject(raw) ? raw : {};
  const fps = Number(s.fps);
  const delay = Number(s.reconnect_delay_sec);
  return {
    fps: Number.isFinite(fps) && fps >= 1 ? Math.min(60, Math.round(fps)) : DEFAULT_CAMERAS_SETTINGS.fps,
    reconnect: typeof s.reconnect === "boolean" ? s.reconnect : DEFAULT_CAMERAS_SETTINGS.reconnect,
    transport: s.transport === "udp" ? "udp" : "tcp",
    reconnect_delay_sec:
      Number.isFinite(delay) && delay >= 0 ? Math.min(300, Math.round(delay)) : DEFAULT_CAMERAS_SETTINGS.reconnect_delay_sec,
  };
}

/** Reads a Cameras node's config, tolerating a node that has never been configured. */
export function readCamerasConfig(config: JsonMap | undefined): { settings: CamerasSettings; cameras: CameraEntry[] } {
  const cameras: CameraEntry[] = [];
  const list = Array.isArray(config?.cameras) ? (config?.cameras as unknown[]) : [];
  for (const raw of list) {
    if (!isObject(raw) || typeof raw.camera_key !== "string" || !raw.camera_key) continue;
    cameras.push({
      camera_key: raw.camera_key,
      enabled: raw.enabled === true,
      ...(typeof raw.node_key === "string" && raw.node_key ? { node_key: raw.node_key } : {}),
      ...(Array.isArray(raw.zones) ? { zones: raw.zones } : {}),
    });
  }
  return { settings: readSettings(config?.settings), cameras };
}

/**
 * The rows the table shows: every camera the Edge reports (a switched-off camera it does not report as
 * disabled), in the Edge's order, each with the node's own entry or a new switched-off one; then entries
 * the Edge no longer reports, so they can be seen and removed instead of vanishing.
 */
export function mergeEdgeCameras(entries: CameraEntry[], edgeCameras: EdgeCameraLike[]): CameraRow[] {
  const byKey = new Map(entries.map((entry) => [entry.camera_key, entry]));
  const seen = new Set<string>();
  const rows: CameraRow[] = [];
  for (const camera of edgeCameras) {
    if (seen.has(camera.camera_key)) continue;
    const entry = byKey.get(camera.camera_key);
    if (camera.enabled === false && !entry) continue;
    seen.add(camera.camera_key);
    rows.push({
      ...(entry ?? { camera_key: camera.camera_key, enabled: false }),
      edgeCameraId: camera.id,
      name: camera.name || "",
      status: camera.status || "unknown",
      onEdge: true,
    });
  }
  for (const entry of entries) {
    if (seen.has(entry.camera_key)) continue;
    rows.push({ ...entry, edgeCameraId: "", name: "", status: "unknown", onEdge: false });
  }
  return rows;
}

/**
 * Gives every enabled camera without a node_key the smallest free "camera-N" (same rule as the backend).
 * `reserved` are keys other nodes of the workflow already use. Keys that exist are never touched.
 */
export function assignNodeKeys<T extends CameraEntry>(rows: T[], reserved: Iterable<string> = []): T[] {
  const taken = new Set<string>(reserved);
  for (const row of rows) if (row.node_key) taken.add(row.node_key);
  let next = 1;
  return rows.map((row) => {
    if (!row.enabled || row.node_key) return row;
    while (taken.has(`camera-${next}`)) next += 1;
    const node_key = `camera-${next}`;
    taken.add(node_key);
    return { ...row, node_key };
  });
}

/** The config to store: settings and the entries. Switched-off cameras keep their zones and key. */
export function toCamerasConfig(settings: CamerasSettings, rows: CameraEntry[]): JsonMap {
  return {
    settings: { ...settings },
    cameras: rows
      // A camera the Edge no longer reports, switched off and with nothing drawn, is just clutter.
      .filter((row) => row.enabled || row.node_key || (row.zones?.length ?? 0) > 0)
      .map((row) => ({
        camera_key: row.camera_key,
        enabled: row.enabled,
        ...(row.node_key ? { node_key: row.node_key } : {}),
        zones: row.zones ?? [],
      })),
  };
}

/** What stops a Cameras node from being deployed; empty when it is fine. */
export function camerasProblems(config: JsonMap | undefined, edgeCameras: EdgeCameraLike[]): string[] {
  const { cameras } = readCamerasConfig(config);
  const enabled = cameras.filter((c) => c.enabled);
  if (enabled.length === 0) return ["Switch on at least one camera in the Cameras node."];
  const onEdge = new Set(edgeCameras.map((c) => c.camera_key));
  return enabled
    .filter((c) => !onEdge.has(c.camera_key))
    .map((c) => `Camera ${c.camera_key} is not on this Edge any more. Switch it off or remove it.`);
}

export const isCamerasNode = (toolType?: string) => toolType === "cameras";
