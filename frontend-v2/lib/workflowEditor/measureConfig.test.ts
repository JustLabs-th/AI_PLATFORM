import assert from "node:assert/strict";
import test from "node:test";
import {
  classNamesOf,
  edgeCameraId,
  measureCameraNode,
  measureReferenceModels,
  parseScaleInput,
  scaleEntered,
} from "./measureConfig";
import type { FlowData, FlowNode } from "./types";

const node = (id: string, toolType: string, config: Record<string, unknown> = {}): FlowNode<FlowData> =>
  ({ id, type: "tool", position: { x: 0, y: 0 }, data: { kind: "tool", toolType, nodeKey: id, label: id, config } }) as FlowNode<FlowData>;

const nodes = [
  node("camera-1", "camera", { edge_id: "edge-a", camera_key: "tl5" }),
  node("model-1", "model", { stage: "primary", task: "detect" }),
  node("pose-1", "model", { stage: "secondary", task: "pose" }),
  node("detect-2", "model", { stage: "secondary", task: "detect" }),
  node("measure-1", "measure", {}),
];

test("only models that publish frame results can be a measurement reference", () => {
  assert.deepEqual(
    measureReferenceModels(nodes).map((model) => model.key),
    ["model-1", "pose-1"]
  );
});

test("a single camera is implied; an unknown camera_node resolves to nothing", () => {
  assert.equal(measureCameraNode({}, nodes)?.id, "camera-1");
  assert.equal(measureCameraNode({ camera_node: "camera-1" }, nodes)?.id, "camera-1");
  assert.equal(measureCameraNode({ camera_node: "camera-9" }, nodes), undefined);
  const twoCameras = [...nodes, node("camera-2", "camera")];
  assert.equal(measureCameraNode({}, twoCameras), undefined);
});

test("an empty scale is null (not measured yet), never 0", () => {
  assert.equal(parseScaleInput(""), null);
  assert.equal(parseScaleInput("   "), null);
  assert.equal(parseScaleInput("5.2"), 5.2);
  assert.equal(parseScaleInput("abc"), null);
  assert.equal(parseScaleInput("-1"), -1); // kept so the backend can name it
});

test("scaleEntered requires every input of the selected method", () => {
  assert.equal(scaleEntered({}), false);
  assert.equal(scaleEntered({ reference_height_mm: null }), false);
  assert.equal(scaleEntered({ reference_height_mm: 5.2 }), true);
  assert.equal(scaleEntered({ scale_method: "camera", camera_distance_mm: 300, pixel_size_um: 3.45 }), false);
  assert.equal(scaleEntered({ scale_method: "camera", camera_distance_mm: 300, pixel_size_um: 3.45, focal_length_mm: 16 }), true);
  assert.equal(scaleEntered({ scale_method: "none" }), false);
});

test("edgeCameraId resolves the bound Edge camera by key", () => {
  const edges = [
    { id: "edge-a", cameras: [{ id: "cam-uuid", camera_key: "tl5", enabled: true }] },
  ] as unknown as Parameters<typeof edgeCameraId>[1];
  assert.equal(edgeCameraId({ edge_id: "edge-a", camera_key: "tl5" }, edges), "cam-uuid");
  assert.equal(edgeCameraId({ edge_id: "edge-a", camera_key: "other" }, edges), "");
  assert.equal(edgeCameraId({ connection_mode: "direct_rtsp", camera_key: "tl5" }, edges), "");
});

test("classNamesOf ignores malformed metadata", () => {
  assert.deepEqual(classNamesOf({ class_names: ["5", "", 3, "D"] }), ["5", "D"]);
  assert.deepEqual(classNamesOf(null), []);
});
