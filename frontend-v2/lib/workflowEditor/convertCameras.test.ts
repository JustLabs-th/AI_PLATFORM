import assert from "node:assert/strict";
import test from "node:test";
import { planCameraConversion, planDuplicateCameraCleanup } from "./convertCameras";
import { readCamerasConfig } from "./cameras";
import type { FlowData, FlowNode } from "./types";

const EDGE = "edge-1";
const zone = (name: string) => ({ id: `z-${name}`, name, polygon: [[0.1, 0.1], [0.4, 0.1], [0.4, 0.5]], trigger_mode: "occupancy", min_dwell_sec: 1 });
const node = (id: string, toolType: string, nodeKey: string, config: Record<string, unknown> = {}): FlowNode<FlowData> =>
  ({ id, type: "tool", data: { kind: "tool", label: toolType, toolType, nodeKey, config } }) as FlowNode<FlowData>;
const cam = (n: number, extra: Record<string, unknown> = {}) =>
  node(`id-${n}`, "camera", `camera-${n}`, { edge_id: EDGE, camera_key: `cam0${n}`, fps: 10, reconnect: true, zones: [zone(`MC0${n}`)], ...extra });

const draft = () => [cam(1), node("m", "model", "model-1"), cam(2), cam(3), node("e", "event", "event-1")];
const id = () => "group-id";

test("the cameras keep their names, cameras and zones, in node order", () => {
  const plan = planCameraConversion(draft(), EDGE, id);
  assert.deepEqual(plan.blockers, []);
  assert.deepEqual(plan.warnings, []);
  const group = plan.nodes.find((n) => n.data.toolType === "cameras");
  assert.ok(group);
  const { cameras, settings } = readCamerasConfig(group.data.config);
  assert.deepEqual(cameras.map((c) => [c.camera_key, c.node_key, c.enabled, c.zones?.length]), [
    ["cam01", "camera-1", true, 1],
    ["cam02", "camera-2", true, 1],
    ["cam03", "camera-3", true, 1],
  ]);
  assert.deepEqual(cameras[1].zones, [zone("MC02")]);
  assert.equal(settings.fps, 10);
});

test("the Cameras node takes the place of the first camera; other nodes are untouched and in order", () => {
  const input = draft();
  const plan = planCameraConversion(input, EDGE, id);
  assert.deepEqual(plan.nodes.map((n) => n.data.toolType), ["cameras", "model", "event"]);
  assert.equal(plan.nodes[1], input[1], "the same objects, not copies");
  assert.equal(plan.nodes[0].id, "group-id");
  assert.equal(plan.nodes[0].data.nodeKey, "cameras-1");
  assert.equal(input.length, 5, "the input is not modified");
});

test("settings that differ become the most common value, and the difference is reported", () => {
  const plan = planCameraConversion([cam(1, { fps: 15 }), cam(2), cam(3, { transport: "udp" }), cam(4)], EDGE, id);
  assert.deepEqual(plan.blockers, []);
  assert.equal(plan.settings.fps, 10);
  assert.equal(plan.settings.transport, "tcp");
  assert.equal(plan.warnings.length, 2);
  assert.match(plan.warnings[0], /FPS differs.*15 on camera-1.*Every camera will use 10/);
  assert.match(plan.warnings[1], /Transport differs.*udp on camera-3/);
});

test("a tie takes the first node's value", () => {
  const plan = planCameraConversion([cam(1, { fps: 15 }), cam(2, { fps: 5 })], EDGE, id);
  assert.equal(plan.settings.fps, 15);
});

test("a setting a node does not set counts as the default", () => {
  const plan = planCameraConversion([cam(1, { fps: undefined }), cam(2, { fps: 10 })], EDGE, id);
  assert.equal(plan.settings.fps, 10);
  assert.deepEqual(plan.warnings, []);
});

test("settings the Cameras node does not keep are reported", () => {
  const plan = planCameraConversion([cam(1, { latency_ms: 500 }), cam(2)], EDGE, id);
  assert.match(plan.warnings.join(" "), /Not carried over: latency_ms on camera-1/);
});

test("a Camera node with no camera is dropped, with a warning", () => {
  const plan = planCameraConversion([cam(1), cam(2, { camera_key: "" })], EDGE, id);
  assert.deepEqual(plan.cameras.map((c) => c.nodeKey), ["camera-1"]);
  assert.match(plan.warnings[0], /camera-2 have no camera chosen and are dropped/);
});

for (const [name, nodes, edge, pattern] of [
  ["no Edge", draft(), null, /no Edge/],
  ["nothing to convert", [node("m", "model", "model-1")], EDGE, /no Camera nodes/],
  ["already a Cameras node", [cam(1), node("g", "cameras", "cameras-1")], EDGE, /already has a Cameras node/],
  ["a direct RTSP camera", [cam(1), cam(2, { connection_mode: "direct_rtsp" })], EDGE, /camera-2 read a direct RTSP stream/],
  ["a camera of another Edge", [cam(1), cam(2, { edge_id: "other" })], EDGE, /camera-2 point at a different Edge/],
  ["the same camera twice", [cam(1), cam(2, { camera_key: "cam01" })], EDGE, /camera-1 and camera-2 use the same camera, cam01/],
  ["no camera chosen anywhere", [cam(1, { camera_key: "" })], EDGE, /None of the Camera nodes has a camera/],
  ["a name that is not valid", [node("x", "camera", "1 bad", { camera_key: "a" })], EDGE, /must start with a letter/],
] as const) {
  test(`blocked: ${name}`, () => {
    const input = [...nodes];
    const plan = planCameraConversion(input, edge, id);
    assert.ok(plan.blockers.some((b) => pattern.test(b)), `blockers: ${JSON.stringify(plan.blockers)}`);
    assert.deepEqual(plan.nodes, input, "nothing changes when it is blocked");
  });
}

test("an unconfigured camera node (no edge_id yet) converts", () => {
  const plan = planCameraConversion([cam(1, { edge_id: undefined })], EDGE, id);
  assert.deepEqual(plan.blockers, []);
});

test("the Cameras node's own key does not collide with an existing one", () => {
  const plan = planCameraConversion([cam(1), node("x", "model", "cameras-1")], EDGE, id);
  assert.equal(plan.nodes.find((n) => n.data.toolType === "cameras")?.data.nodeKey, "cameras-2");
});

test("binding_key that only repeats the node key is not reported, a different one is", () => {
  assert.deepEqual(planCameraConversion([cam(1, { binding_key: "camera-1" })], EDGE, id).warnings, []);
  assert.match(planCameraConversion([cam(1, { binding_key: "other" })], EDGE, id).warnings.join(" "), /binding_key on camera-1/);
});

test("Camera nodes left over from a conversion are found and removed; the Cameras node wins", () => {
  const converted = planCameraConversion([cam(1), cam(2), node("m", "model", "model-1")], EDGE, id).nodes;
  const both = [...converted, cam(1), cam(2)]; // what an old Save node stored: the Cameras node and the old nodes
  const cleanup = planDuplicateCameraCleanup(both);
  assert.deepEqual(cleanup.duplicates.map((n) => n.id), ["id-1", "id-2"]);
  assert.deepEqual(cleanup.nodes.map((n) => n.data.toolType), ["cameras", "model"]);
});

test("a Camera node that repeats nothing is not a duplicate", () => {
  const group = planCameraConversion([cam(1)], EDGE, id).nodes[0];
  const other = cam(7); // camera cam07, not listed
  const renamed = cam(1, { camera_key: "cam01" }); // the same camera listed under another name
  renamed.data.nodeKey = "front-door";
  const cleanup = planDuplicateCameraCleanup([group, other, renamed]);
  assert.deepEqual(cleanup.duplicates, []);
  assert.equal(cleanup.nodes.length, 3);
});

test("without a Cameras node there is nothing to clean up", () => {
  const input = [cam(1), cam(2)];
  assert.deepEqual(planDuplicateCameraCleanup(input).duplicates, []);
  assert.equal(planDuplicateCameraCleanup(input).nodes, input);
});
