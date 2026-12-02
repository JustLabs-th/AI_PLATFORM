import assert from "node:assert/strict";
import test from "node:test";
import { edgeCameraNodeCount, edgeLabel, freeEdges } from "./workflowEdges";

const edges = [
  { id: "e1", edge_key: "k1", name: "Unit 1" },
  { id: "e2", edge_key: "k2", name: "" },
  { id: "e3", edge_key: "k3", name: "Unit 3", access_status: "disabled" },
  { id: "e4", edge_key: "k4", name: "Unit 4", access_status: "active" },
];

test("an Edge held by a live workflow is not free", () => {
  const free = freeEdges(edges, [{ edge_id: "e1", status: "draft" }]);
  assert.deepEqual(free.map((e) => e.id), ["e2", "e4"]);
});

test("an archived workflow does not hold its Edge", () => {
  const free = freeEdges(edges, [{ edge_id: "e1", status: "archived" }]);
  assert.ok(free.some((e) => e.id === "e1"));
});

test("a workflow that has no Edge yet holds nothing", () => {
  assert.equal(freeEdges(edges, [{ edge_id: null, status: "draft" }]).length, 3);
});

test("a disabled Edge is never offered", () => {
  assert.ok(!freeEdges(edges, []).some((e) => e.id === "e3"));
});

test("edgeLabel falls back from name to key to a dash", () => {
  assert.equal(edgeLabel(edges[0]), "Unit 1");
  assert.equal(edgeLabel(edges[1]), "k2");
  assert.equal(edgeLabel(undefined), "—");
});

test("edgeCameraNodeCount counts Edge-camera nodes only", () => {
  const draft = {
    nodes: [
      { data: { toolType: "camera", config: {} } },
      { data: { toolType: "camera", config: { connection_mode: "edge_camera" } } },
      { data: { toolType: "camera", config: { connection_mode: "direct_rtsp" } } },
      { data: { toolType: "model", config: {} } },
    ],
  };
  assert.equal(edgeCameraNodeCount(draft), 2);
  assert.equal(edgeCameraNodeCount(JSON.stringify(draft)), 2);
  assert.equal(edgeCameraNodeCount("not json"), 0);
  assert.equal(edgeCameraNodeCount(null), 0);
  assert.equal(edgeCameraNodeCount({ nodes: "x" }), 0);
});
