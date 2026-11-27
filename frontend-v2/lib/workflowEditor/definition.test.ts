import assert from "node:assert/strict";
import test from "node:test";
import { newWorkflowDefinition, toApiWorkflowDefinition } from "./definition";
import type { WorkflowDefinition } from "./types";

const tool = (id: string) => ({
  id,
  type: "tool",
  position: { x: 0, y: 0 },
  data: { kind: "tool", toolType: "camera", nodeKey: id },
});
const edge = (source: string, target = "main") => ({ id: `edge-${source}-${target}`, source, target, type: "tool_binding" });

function build(nodeIds: string[], edges: ReturnType<typeof edge>[]): { source: string; target: string }[] {
  const base = newWorkflowDefinition();
  const def = { ...base, nodes: [...base.nodes, ...nodeIds.map(tool)], edges } as unknown as WorkflowDefinition;
  return toApiWorkflowDefinition(def).edges as { source: string; target: string }[];
}

test("an edge left behind by a removed node is not sent to the backend", () => {
  // cam2 was removed from the node list, but its edge is still in the definition.
  const out = build(["cam1"], [edge("cam1"), edge("cam2")]);
  assert.deepEqual(out.map((e) => e.source), ["cam1"]);
});

test("every tool node still gets exactly one edge to main", () => {
  const out = build(["cam1", "cam2"], [edge("cam1")]);
  assert.deepEqual(out.map((e) => e.source).sort(), ["cam1", "cam2"]);
  assert.ok(out.every((e) => e.target === "main"));
});

test("a reversed edge (main -> tool) is flipped, not dropped", () => {
  const out = build(["cam1"], [{ id: "e", source: "main", target: "cam1", type: "tool_binding" }]);
  assert.deepEqual(out, [{ id: "e", source: "cam1", target: "main", type: "tool_binding", animated: false }]);
});
