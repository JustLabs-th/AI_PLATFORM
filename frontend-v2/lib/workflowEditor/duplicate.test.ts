import assert from "node:assert/strict";
import test from "node:test";
import { duplicateDraft } from "./duplicate";

const draft = () => ({
  schema_version: 2,
  nodes: [
    {
      id: "cam",
      type: "tool",
      data: {
        toolType: "camera",
        configComplete: true,
        config: {
          connection_mode: "edge_camera",
          edge_id: "old-edge",
          camera_key: "cam1",
          rtsp_url: "rtsp://x/${CAM}",
          zones: [{ id: "z1" }],
          fps: 5,
        },
      },
    },
    { id: "m", type: "tool", data: { toolType: "model", config: { model_id: "abc", edge_id: "x" } } },
  ],
  edges: [{ id: "e", source: "cam", target: "m" }],
});

test("camera node loses zones and camera, and points at the new Edge", () => {
  const out = duplicateDraft(draft(), "new-edge") as ReturnType<typeof draft>;
  const cfg = out.nodes[0].data.config as Record<string, unknown>;
  assert.deepEqual(cfg, { connection_mode: "edge_camera", edge_id: "new-edge", fps: 5 });
  assert.equal(out.nodes[0].data.configComplete, false);
});

test("a camera node with no connection mode set also gets the new Edge", () => {
  const src = draft();
  delete (src.nodes[0].data.config as Record<string, unknown>).connection_mode;
  const out = duplicateDraft(src, "new-edge") as ReturnType<typeof draft>;
  assert.equal((out.nodes[0].data.config as Record<string, unknown>).edge_id, "new-edge");
});

test("a direct RTSP camera node is not tied to an Edge and loses its URL", () => {
  const src = draft();
  (src.nodes[0].data.config as Record<string, unknown>).connection_mode = "direct_rtsp";
  const out = duplicateDraft(src, "new-edge") as ReturnType<typeof draft>;
  const cfg = out.nodes[0].data.config as Record<string, unknown>;
  assert.equal(cfg.edge_id, undefined);
  assert.equal(cfg.rtsp_url, undefined);
});

test("non-camera nodes and edges are copied unchanged", () => {
  const out = duplicateDraft(draft(), "new-edge") as ReturnType<typeof draft>;
  assert.deepEqual(out.nodes[1], draft().nodes[1]);
  assert.deepEqual(out.edges, draft().edges);
});

test("the source draft is not mutated", () => {
  const src = draft();
  duplicateDraft(src, "new-edge");
  assert.deepEqual(src, draft());
});

test("a Cameras node keeps its settings and loses the old Edge's cameras", () => {
  const src = {
    nodes: [
      {
        id: "g",
        type: "tool",
        data: {
          toolType: "cameras",
          config: { settings: { fps: 12 }, cameras: [{ camera_key: "a", enabled: true, node_key: "camera-1", zones: [{ id: "z" }] }] },
        },
      },
    ],
  };
  const out = duplicateDraft(src, "new-edge") as typeof src;
  assert.deepEqual(out.nodes[0].data.config, { settings: { fps: 12 }, cameras: [] });
  assert.equal(src.nodes[0].data.config.cameras.length, 1, "the source is not mutated");
});

test("a JSON string draft stays a string", () => {
  const out = duplicateDraft(JSON.stringify(draft()), "new-edge");
  assert.equal(typeof out, "string");
  const parsed = JSON.parse(out as string);
  assert.equal(parsed.nodes[0].data.config.zones, undefined);
  assert.equal(parsed.nodes[0].data.config.edge_id, "new-edge");
});

test("unparseable input is returned unchanged", () => {
  assert.equal(duplicateDraft("not json", "new-edge"), "not json");
  assert.equal(duplicateDraft(null, "new-edge"), null);
});
