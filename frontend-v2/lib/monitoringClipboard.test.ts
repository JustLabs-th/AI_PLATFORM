import assert from "node:assert/strict";
import test from "node:test";
import type { Edge, Node } from "@xyflow/react";
import { PASTE_OFFSET, copySelection, pasteClipboard } from "./monitoringClipboard";

type N = Node<Record<string, unknown>>;
const node = (id: string, x: number, selected: boolean, data: Record<string, unknown> = {}): N => ({
  id,
  type: "asset",
  position: { x, y: 0 },
  selected,
  data: { assetType: "server", label: id, ...data },
});

const nodes = [
  node("asset:a", 0, true, { hostKey: "vm:101" }),
  node("asset:b", 200, true),
  node("asset:c", 400, false),
];
const edges: Edge[] = [
  { id: "e-ab", source: "asset:a", target: "asset:b", type: "pipeline", data: { protocol: "ethernet" } },
  { id: "e-bc", source: "asset:b", target: "asset:c", type: "pipeline" },
];

test("copy takes selected nodes and only the edges between them", () => {
  const clip = copySelection(nodes, edges)!;
  assert.deepEqual(clip.nodes.map((n) => n.id), ["asset:a", "asset:b"]);
  assert.deepEqual(clip.edges.map((e) => e.id), ["e-ab"]);
  assert.equal(copySelection([node("x", 0, false)], []), null);
});

test("paste gives new ids, keeps prefixes and data, rewires edges, shifts and selects", () => {
  let n = 0;
  const pasted = pasteClipboard(copySelection(nodes, edges)!, 1, () => `new${++n}`);
  assert.deepEqual(pasted.nodes.map((p) => p.id), ["asset:new1", "asset:new2"]);
  assert.deepEqual(pasted.nodes.map((p) => p.position), [
    { x: PASTE_OFFSET, y: PASTE_OFFSET },
    { x: 200 + PASTE_OFFSET, y: PASTE_OFFSET },
  ]);
  assert.ok(pasted.nodes.every((p) => p.selected));
  assert.equal(pasted.nodes[0].data.hostKey, "vm:101");
  assert.deepEqual(
    pasted.edges.map((e) => [e.id, e.source, e.target]),
    [["edge:new3", "asset:new1", "asset:new2"]]
  );
  assert.equal((pasted.edges[0].data as { protocol: string }).protocol, "ethernet");
});

test("repeated pastes step further away; the clipboard is not changed by edits or pastes", () => {
  const clip = copySelection(nodes, edges)!;
  (nodes[0].data as Record<string, unknown>).label = "edited after copy";
  const second = pasteClipboard(clip, 2, () => "x");
  assert.equal(second.nodes[0].position.x, 2 * PASTE_OFFSET);
  assert.equal(clip.nodes[0].data.label, "asset:a");
  second.nodes[0].data.label = "changed pasted copy";
  assert.equal(clip.nodes[0].data.label, "asset:a");
  assert.equal(clip.nodes[0].position.x, 0);
});
