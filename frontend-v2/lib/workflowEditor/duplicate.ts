/**
 * Copy of a workflow draft for another Edge. Zones and the chosen camera belong to one camera's
 * view, so a camera node loses `zones`, `camera_key` and `rtsp_url`; the operator picks a camera of
 * the new Edge and draws the zones again. An Edge-camera node is pointed at the new Edge straight
 * away (one Edge, one workflow). Everything else (models, logic, event config, edges) is copied as
 * is. Secrets are never in a draft (`${KEY}` bindings only), so nothing sensitive travels with it.
 */
const CAMERA_BOUND_KEYS = ["zones", "camera_key", "rtsp_url"] as const;

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

function retargetCameraNode(node: Json, edgeId: string): Json {
  const data = isObject(node.data) ? node.data : null;
  if (data?.toolType === "cameras") {
    // The cameras listed are the old Edge's; the editor lists the new Edge's cameras itself. The shared
    // settings stay.
    const config: Json = isObject(data.config) ? { ...data.config, cameras: [] } : { cameras: [] };
    return { ...node, data: { ...data, config } };
  }
  if (!data || data.toolType !== "camera") return node;
  const config: Json = isObject(data.config) ? { ...data.config } : {};
  for (const key of CAMERA_BOUND_KEYS) delete config[key];
  if (config.connection_mode === "direct_rtsp") {
    delete config.edge_id;
  } else {
    config.edge_id = edgeId;
  }
  return { ...node, data: { ...data, config, configComplete: false } };
}

/** Returns a deep copy of `draft` (object or JSON string) re-aimed at `edgeId`. */
export function duplicateDraft(draft: unknown, edgeId: string): unknown {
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
    copy.nodes = copy.nodes.map((n) => (isObject(n) ? retargetCameraNode(n, edgeId) : n));
  }
  return wasString ? JSON.stringify(copy) : copy;
}
