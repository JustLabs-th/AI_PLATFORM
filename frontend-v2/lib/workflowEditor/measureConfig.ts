import type { FlowData, FlowNode, JsonMap } from "./types";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";
import { readCamerasConfig } from "./cameras";

/**
 * Image Measure node (ADR 009) helpers. The node runs a fixed operation in the
 * Edge's native runtime and its result reaches `main(event)` as
 * `event.measurements["<node key>"]`; ai-service validates the same rules
 * (workflow_measure_validation.go), these only drive the editor.
 */

export type MeasureScaleMethod = "reference_height_mm" | "mm_per_px" | "camera" | "none";

export interface NodeOption {
  key: string;
  label: string;
}

export interface ReferenceModelOption extends NodeOption {
  stage: string;
  task: string;
}

/** A horizontal band across the middle of the frame: a sensible first ROI for a center line. */
export const DEFAULT_LINE_ROI: number[][] = [
  [0, 0.35],
  [1, 0.35],
  [1, 0.65],
  [0, 0.65],
];

export const nodeKeyOf = (node: FlowNode<FlowData>): string =>
  String(node.data?.nodeKey || node.data?.tool_key || node.id || "");

const configOf = (node: FlowNode<FlowData>): JsonMap =>
  (node.data?.config as JsonMap | undefined) ?? {};

/**
 * Model nodes a measurement can use: the primary detect model and secondary
 * pose models. Only those publish per-frame results on the Edge; a secondary
 * detect model publishes none, so a measurement on it would never appear.
 */
export function measureReferenceModels(nodes: FlowNode<FlowData>[]): ReferenceModelOption[] {
  return nodes
    .filter((node) => node.data?.toolType === "model")
    .map((node) => {
      const config = configOf(node);
      return {
        key: nodeKeyOf(node),
        label: String(node.data?.label || nodeKeyOf(node)),
        stage: String(config.stage || "primary"),
        task: String(config.task || "detect"),
      };
    })
    .filter((model) => (model.stage === "primary" ? model.task === "detect" : model.task === "pose"));
}

/**
 * The camera nodes the runtime will see: every Camera node as it is, and one per switched-on camera of a
 * Cameras node (ADR 012), named by its node_key and pinned to the workflow's Edge. The Cameras node is
 * expanded to exactly these at publish, so a Measure node chooses among them by node key either way.
 */
export function runtimeCameraNodes(
  nodes: FlowNode<FlowData>[],
  workflowEdgeId?: string | null
): FlowNode<FlowData>[] {
  const out: FlowNode<FlowData>[] = [];
  for (const node of nodes) {
    if (node.data?.toolType === "camera") {
      out.push(node);
    } else if (node.data?.toolType === "cameras") {
      for (const camera of readCamerasConfig(configOf(node)).cameras) {
        if (!camera.enabled || !camera.node_key) continue;
        out.push({
          id: `${node.id}:${camera.node_key}`,
          type: "tool",
          position: { x: 0, y: 0 },
          data: {
            kind: "tool",
            label: `${camera.node_key} · ${camera.camera_key}`,
            toolType: "camera",
            nodeKey: camera.node_key,
            config: { camera_key: camera.camera_key, ...(workflowEdgeId ? { edge_id: workflowEdgeId } : {}) },
          },
        } as FlowNode<FlowData>);
      }
    }
  }
  return out;
}

export function cameraNodeOptions(nodes: FlowNode<FlowData>[], workflowEdgeId?: string | null): NodeOption[] {
  return runtimeCameraNodes(nodes, workflowEdgeId).map((node) => ({
    key: nodeKeyOf(node),
    label: String(node.data?.label || nodeKeyOf(node)),
  }));
}

/** The camera node a Measure node runs on: the selected one, or the only camera. */
export function measureCameraNode(
  config: JsonMap,
  nodes: FlowNode<FlowData>[],
  workflowEdgeId?: string | null
): FlowNode<FlowData> | undefined {
  const cameras = runtimeCameraNodes(nodes, workflowEdgeId);
  const selected = String(config.camera_node ?? "");
  if (!selected) return cameras.length === 1 ? cameras[0] : undefined;
  return cameras.find((node) => nodeKeyOf(node) === selected);
}

/**
 * The Edge camera id (not its camera_key) behind a camera node's config, for
 * opening a still frame; "" when the node is not bound to an Edge camera.
 */
export function edgeCameraId(cameraConfig: JsonMap, edges: EdgeWithCameras[]): string {
  const mode = String(cameraConfig.connection_mode || "edge_camera");
  if (mode !== "edge_camera" || !cameraConfig.camera_key) return "";
  const edge = edges.find((candidate) => candidate.id === cameraConfig.edge_id);
  const camera = (edge?.cameras ?? []).find(
    (candidate) => candidate.enabled !== false && candidate.camera_key === cameraConfig.camera_key
  );
  return camera?.id ?? "";
}

/**
 * Parses a scale input. Empty means "not measured yet" and is stored as null:
 * the Edge then reports distance_px and a null distance_mm. Anything else is
 * kept as typed so the backend's validation can name a bad value.
 */
export function parseScaleInput(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** The scale inputs a method needs, in display order. */
export function scaleFields(method: MeasureScaleMethod): Array<{ field: string; label: string; unit: string }> {
  switch (method) {
    case "reference_height_mm":
      return [{ field: "reference_height_mm", label: "Reference object height", unit: "mm" }];
    case "mm_per_px":
      return [{ field: "mm_per_px", label: "Scale", unit: "mm/px" }];
    case "camera":
      return [
        { field: "camera_distance_mm", label: "Camera to object", unit: "mm" },
        { field: "pixel_size_um", label: "Pixel size", unit: "µm" },
        { field: "focal_length_mm", label: "Focal length", unit: "mm" },
      ];
    default:
      return [];
  }
}

/** Whether every input of the selected scale method has a positive value. */
export function scaleEntered(config: JsonMap): boolean {
  const method = String(config.scale_method || "reference_height_mm") as MeasureScaleMethod;
  const fields = scaleFields(method);
  return fields.length > 0 && fields.every(({ field }) => typeof config[field] === "number" && (config[field] as number) > 0);
}

/** The model's class names, or [] when unknown. */
export function classNamesOf(metadata: unknown): string[] {
  const names = (metadata as { class_names?: unknown } | null)?.class_names;
  return Array.isArray(names) ? names.filter((name): name is string => typeof name === "string" && Boolean(name.trim())) : [];
}
