/**
 * Turns the Camera nodes of an existing workflow into one Cameras node (ADR 012).
 *
 * What the runtime sees must not change: each camera keeps the name the logic uses (its old node key,
 * "camera-3" stays "camera-3"), its camera and its zones. Camera nodes are removed, and the Cameras node
 * takes the place of the first. The settings become one set for every camera, so when the old nodes
 * disagreed the most common value is used and the difference is reported. Anything that would make the
 * conversion change behaviour is a blocker, and nothing is converted.
 */
import { randomId } from "@/lib/uuid";
import {
  DEFAULT_CAMERAS_SETTINGS,
  readCamerasConfig,
  toCamerasConfig,
  type CameraEntry,
  type CamerasSettings,
} from "./cameras";
import type { FlowData, FlowNode, JsonMap } from "./types";

const NODE_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
// What a Camera node stores that the Cameras node keeps (or makes shared). Anything else is not carried over.
const KNOWN_KEYS = new Set([
  "edge_id",
  "camera_key",
  "zones",
  "fps",
  "reconnect",
  "reconnect_delay_sec",
  "transport",
  "connection_mode",
]);

export interface CameraConversion {
  /** Why the conversion cannot be done; empty when it can. */
  blockers: string[];
  /** What changes or is not carried over, to show before the author confirms. */
  warnings: string[];
  /** The cameras that will be listed, in node order. */
  cameras: { nodeKey: string; cameraKey: string; zones: number }[];
  settings: CamerasSettings;
  /** The workflow's nodes after the conversion; the input unchanged when there are blockers. */
  nodes: FlowNode<FlowData>[];
}

const configOf = (node: FlowNode<FlowData>): JsonMap => (node.data?.config as JsonMap | undefined) ?? {};
const keyOf = (node: FlowNode<FlowData>): string => String(node.data?.nodeKey || node.data?.tool_key || node.id);

/** The most common value; the first one seen wins a tie. */
function mostCommon<T>(values: T[]): T {
  const counts = new Map<string, { value: T; count: number }>();
  for (const value of values) {
    const key = JSON.stringify(value);
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { value, count: 1 });
  }
  let best: { value: T; count: number } | undefined;
  for (const entry of counts.values()) if (!best || entry.count > best.count) best = entry;
  return best!.value;
}

export function planCameraConversion(
  nodes: FlowNode<FlowData>[],
  workflowEdgeId: string | null,
  newId: () => string = randomId
): CameraConversion {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const plain = nodes.filter((n) => n.data?.toolType === "camera");
  const settings = { ...DEFAULT_CAMERAS_SETTINGS };
  const result = (): CameraConversion => ({ blockers, warnings, cameras: [], settings, nodes });

  if (!workflowEdgeId) blockers.push("This workflow has no Edge yet. Choose its Edge from the Workflows list first.");
  if (plain.length === 0) blockers.push("There are no Camera nodes to convert.");
  if (nodes.some((n) => n.data?.toolType === "cameras")) blockers.push("This workflow already has a Cameras node.");
  const direct = plain.filter((n) => configOf(n).connection_mode === "direct_rtsp");
  if (direct.length > 0) {
    blockers.push(`${direct.map(keyOf).join(", ")} read a direct RTSP stream; the Cameras node lists only the Edge's cameras.`);
  }
  const elsewhere = plain.filter((n) => {
    const edge = configOf(n).edge_id;
    return typeof edge === "string" && edge !== "" && edge !== workflowEdgeId;
  });
  if (elsewhere.length > 0) {
    blockers.push(`${elsewhere.map(keyOf).join(", ")} point at a different Edge than this workflow's.`);
  }
  const badKeys = plain.filter((n) => !NODE_KEY_PATTERN.test(keyOf(n)));
  if (badKeys.length > 0) {
    blockers.push(`${badKeys.map(keyOf).join(", ")}: the name must start with a letter and use only letters, digits, - or _.`);
  }
  if (blockers.length > 0) return result();

  const withCamera = plain.filter((n) => typeof configOf(n).camera_key === "string" && configOf(n).camera_key !== "");
  const without = plain.filter((n) => !withCamera.includes(n));
  if (without.length > 0) {
    warnings.push(`${without.map(keyOf).join(", ")} have no camera chosen and are dropped.`);
  }
  const seen = new Map<string, string>();
  for (const node of withCamera) {
    const cameraKey = String(configOf(node).camera_key);
    const first = seen.get(cameraKey);
    if (first) blockers.push(`${first} and ${keyOf(node)} use the same camera, ${cameraKey}.`);
    else seen.set(cameraKey, keyOf(node));
  }
  if (withCamera.length === 0) blockers.push("None of the Camera nodes has a camera chosen.");
  if (blockers.length > 0) return result();

  // One set of settings: the most common value, reported when the nodes disagree.
  const pick = <K extends keyof CamerasSettings>(key: K, label: string, unit = ""): void => {
    const values = withCamera.map((n) => (configOf(n)[key] as CamerasSettings[K] | undefined) ?? DEFAULT_CAMERAS_SETTINGS[key]);
    const chosen = mostCommon(values);
    settings[key] = chosen;
    if (new Set(values.map((v) => JSON.stringify(v))).size > 1) {
      const detail = withCamera
        .map((n, i) => `${String(values[i])}${unit} on ${keyOf(n)}`)
        .join(", ");
      warnings.push(`${label} differs between the cameras (${detail}). Every camera will use ${String(chosen)}${unit}.`);
    }
  };
  pick("fps", "FPS");
  pick("transport", "Transport");
  pick("reconnect_delay_sec", "Reconnect delay", " s");
  pick("reconnect", "Reconnect");

  const ignored = withCamera.flatMap((n) =>
    Object.entries(configOf(n))
      .filter(([key, value]) => !KNOWN_KEYS.has(key) && value !== undefined && value !== null && value !== "")
      // binding_key is a leftover of the first editor and only repeats the node's own key.
      .filter(([key, value]) => !(key === "binding_key" && value === keyOf(n)))
      .map(([key]) => `${key} on ${keyOf(n)}`)
  );
  if (ignored.length > 0) warnings.push(`Not carried over: ${ignored.join(", ")}.`);

  const entries: CameraEntry[] = withCamera.map((n) => ({
    camera_key: String(configOf(n).camera_key),
    enabled: true,
    node_key: keyOf(n),
    zones: Array.isArray(configOf(n).zones) ? (configOf(n).zones as unknown[]) : [],
  }));

  const taken = new Set(nodes.map((n) => String(n.data?.nodeKey || "")));
  let seq = 1;
  while (taken.has(`cameras-${seq}`)) seq += 1;
  const group: FlowNode<FlowData> = {
    id: newId(),
    type: "tool",
    data: {
      kind: "tool",
      label: "Cameras",
      toolType: "cameras",
      nodeKey: `cameras-${seq}`,
      config: toCamerasConfig(settings, entries),
      configComplete: true,
    },
  };

  const converted: FlowNode<FlowData>[] = [];
  let placed = false;
  for (const node of nodes) {
    if (node.data?.toolType !== "camera") {
      converted.push(node);
    } else if (!placed) {
      converted.push(group);
      placed = true;
    }
  }
  return {
    blockers,
    warnings,
    cameras: entries.map((e) => ({ nodeKey: String(e.node_key), cameraKey: e.camera_key, zones: e.zones?.length ?? 0 })),
    settings,
    nodes: converted,
  };
}

export interface DuplicateCleanup {
  /** Camera nodes that only repeat a camera the Cameras node already lists under the same name. */
  duplicates: FlowNode<FlowData>[];
  /** The node list without them. */
  nodes: FlowNode<FlowData>[];
}

/**
 * A draft can hold both a Cameras node and the Camera nodes it was converted from (a conversion saved one node at
 * a time did that before the fix in 0.1.57). Backend validation then reports every camera as configured more than once.
 * A Camera node is a duplicate when the Cameras node lists the same camera under the same name; the Cameras node is the
 * one that was edited since, so it wins and the Camera node goes. Camera nodes that repeat nothing are left alone.
 */
export function planDuplicateCameraCleanup(nodes: FlowNode<FlowData>[]): DuplicateCleanup {
  const group = nodes.find((n) => n.data?.toolType === "cameras");
  if (!group) return { duplicates: [], nodes };
  const listed = new Map<string, string>();
  for (const camera of readCamerasConfig(configOf(group)).cameras) {
    if (camera.node_key) listed.set(camera.camera_key, camera.node_key);
  }
  const duplicates = nodes.filter((n) => {
    if (n.data?.toolType !== "camera") return false;
    const cameraKey = configOf(n).camera_key;
    return typeof cameraKey === "string" && listed.get(cameraKey) === keyOf(n);
  });
  if (duplicates.length === 0) return { duplicates, nodes };
  const gone = new Set(duplicates.map((n) => n.id));
  return { duplicates, nodes: nodes.filter((n) => !gone.has(n.id)) };
}
