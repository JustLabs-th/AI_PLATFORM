/**
 * Copy of a workflow draft for another Edge. Zones and camera bindings belong to one camera's
 * view, so a camera node keeps its connection mode but loses everything tied to the old camera;
 * the operator picks the new Edge/camera and draws the zones again. Everything else (models,
 * logic blocks, event config, edges) is copied as is. Secrets are never in a draft (`${KEY}`
 * bindings only), so nothing sensitive travels with the copy.
 */
const CAMERA_BOUND_KEYS = ["zones", "edge_id", "camera_key", "rtsp_url"] as const;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function clearCameraNode(node: Json): Json {
  const data = isObject(node.data) ? node.data : null;
  if (!data || data.toolType !== "camera") return node;
  const config: Json = isObject(data.config) ? { ...data.config } : {};
  for (const key of CAMERA_BOUND_KEYS) delete config[key];
  return { ...node, data: { ...data, config, configComplete: false } };
}

/** Returns a deep copy of `draft` (object or JSON string) with camera-bound config removed. */
export function duplicateDraft(draft: unknown): unknown {
  let value = draft;
  const wasString = typeof value === "string";
  if (wasString) {
    try {
      value = JSON.parse(value as string);
    } catch {
      return draft;
    }
  }
  if (!isObject(value)) return draft;
  const copy = structuredClone(value) as Json;
  if (Array.isArray(copy.nodes)) {
    copy.nodes = copy.nodes.map((n) => (isObject(n) ? clearCameraNode(n) : n));
  }
  return wasString ? JSON.stringify(copy) : copy;
}
