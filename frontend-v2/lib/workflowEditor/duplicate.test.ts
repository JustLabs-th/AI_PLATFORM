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
          edge_id: "e1",
          camera_key: "cam1",
          rtsp_url: "rtsp://x/${CAM}",
          zones: [{ id: "z1" }],
          fps: 5,
        },
      },
    },
    { id: "m", type: "tool", data: { toolType: "model", config: { model_id: "abc" } } },
  ],
  edges: [{ id: "e", source: "cam", target: "m" }],
});

test("camera node loses zones and camera binding but keeps the rest", () => {
  const out = duplicateDraft(draft()) as ReturnType<typeof draft>;
  const cfg = out.nodes[0].data.config as Record<string, unknown>;
  assert.deepEqual(cfg, { connection_mode: "edge_camera", fps: 5 });
  assert.equal(out.nodes[0].data.configComplete, false);
});

test("non-camera nodes and edges are copied unchanged", () => {
  const out = duplicateDraft(draft()) as ReturnType<typeof draft>;
  assert.deepEqual(out.nodes[1], draft().nodes[1]);
  assert.deepEqual(out.edges, draft().edges);
});

test("the source draft is not mutated", () => {
  const src = draft();
  duplicateDraft(src);
  assert.deepEqual(src, draft());
});

test("a JSON string draft stays a string", () => {
  const out = duplicateDraft(JSON.stringify(draft()));
  assert.equal(typeof out, "string");
  const parsed = JSON.parse(out as string);
  assert.equal(parsed.nodes[0].data.config.zones, undefined);
});

test("unparseable input is returned unchanged", () => {
  assert.equal(duplicateDraft("not json"), "not json");
  assert.equal(duplicateDraft(null), null);
});
