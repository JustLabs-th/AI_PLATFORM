import assert from "node:assert/strict";
import test from "node:test";
import { draftWithSavedNode, type DraftLike } from "./saveNode";

const node = (id: string, toolType: string, extra: Record<string, unknown> = {}) => ({ id, data: { toolType }, ...extra });
const edge = (source: string) => ({ id: `edge-${source}-main`, source, target: "main" });
const draft = (nodes: ReturnType<typeof node>[], edges: ReturnType<typeof edge>[], extra: Record<string, unknown> = {}): DraftLike => ({
  schema_version: 2,
  nodes,
  edges,
  ...extra,
});

test("saving one node changes only that node; other unsaved edits stay unsaved", () => {
  const saved = draft([node("main", "main"), node("m", "model", { v: 1 }), node("e", "event", { v: 1 })], [edge("m"), edge("e")]);
  const current = draft([node("main", "main"), node("m", "model", { v: 2 }), node("e", "event", { v: 2 })], [edge("m"), edge("e")]);
  const out = draftWithSavedNode(saved, current, "m")!;
  assert.equal(out.nodes.find((n) => n.id === "m")?.v, 2);
  assert.equal(out.nodes.find((n) => n.id === "e")?.v, 1, "the other node is left as saved");
});

test("a node that is new to the saved draft is added with its new edges only", () => {
  const saved = draft([node("main", "main")], []);
  const current = draft([node("main", "main"), node("m", "model")], [edge("m")]);
  const out = draftWithSavedNode(saved, current, "m")!;
  assert.deepEqual(out.nodes.map((n) => n.id), ["main", "m"]);
  assert.deepEqual(out.edges.map((e) => e.id), ["edge-m-main"]);
});

test("a node removed in the editor stays in the saved draft when another node is saved", () => {
  const saved = draft([node("main", "main"), node("m", "model"), node("old", "model")], [edge("m"), edge("old")]);
  const current = draft([node("main", "main"), node("m", "model", { v: 2 })], [edge("m")]);
  const out = draftWithSavedNode(saved, current, "m")!;
  assert.ok(out.nodes.some((n) => n.id === "old"), "removals are saved only by a full save");
});

test("saving the Cameras node also saves the removal of the Camera nodes it replaced", () => {
  const saved = draft(
    [node("main", "main"), node("c1", "camera"), node("c2", "camera"), node("m", "model")],
    [edge("c1"), edge("c2"), edge("m")]
  );
  const current = draft([node("main", "main"), node("g", "cameras"), node("m", "model")], [edge("g"), edge("m")]);
  const out = draftWithSavedNode(saved, current, "g")!;
  assert.deepEqual(out.nodes.map((n) => n.id).sort(), ["g", "m", "main"], "the old Camera nodes are gone, the rest is kept");
  assert.deepEqual(out.edges.map((e) => e.source).sort(), ["g", "m"], "the old cameras' edges go with them");
});

test("only Camera nodes the editor no longer has are removed with the Cameras node", () => {
  const saved = draft([node("main", "main"), node("c1", "camera"), node("c2", "camera"), node("m", "model")], [edge("c1"), edge("c2"), edge("m")]);
  // c2 is still in the editor (not converted), the model was removed: neither is touched by saving the Cameras node.
  const current = draft([node("main", "main"), node("c2", "camera"), node("g", "cameras")], [edge("c2"), edge("g")]);
  const out = draftWithSavedNode(saved, current, "g")!;
  assert.deepEqual(out.nodes.map((n) => n.id).sort(), ["c2", "g", "m", "main"]);
});

test("a Cameras node already saved is just replaced, nothing else changes", () => {
  const saved = draft([node("main", "main"), node("g", "cameras", { v: 1 })], [edge("g")]);
  const current = draft([node("main", "main"), node("g", "cameras", { v: 2 })], [edge("g")]);
  const out = draftWithSavedNode(saved, current, "g")!;
  assert.equal(out.nodes.find((n) => n.id === "g")?.v, 2);
  assert.equal(out.nodes.length, 2);
  assert.equal(out.edges.length, 1);
});

test("an unknown node id saves nothing", () => {
  const d = draft([node("main", "main")], []);
  assert.equal(draftWithSavedNode(d, d, "nope"), null);
});

test("the draft's other fields (runtime, schema_version) are kept", () => {
  const saved = draft([node("main", "main")], [], { runtime: { backend: "deepstream" } });
  const current = draft([node("main", "main"), node("g", "cameras")], [edge("g")]);
  assert.deepEqual(draftWithSavedNode(saved, current, "g")!.runtime, { backend: "deepstream" });
});
