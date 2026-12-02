/**
 * The draft that "save this node" stores: the last saved draft with this one node (and its edges) taken from
 * the editor, every other unsaved edit left unsaved.
 *
 * One exception, for the Cameras node (ADR 012): it stands in for the Camera nodes it was converted from, so
 * saving it also saves their removal. Otherwise the saved draft would list every camera twice (a Cameras node
 * and the old Camera nodes) and validation would report each camera as "configured more than once".
 */
interface DraftNode {
  id: string;
  data?: { toolType?: unknown };
  [key: string]: unknown;
}
interface DraftEdge {
  id: string;
  source: string;
  target: string;
  [key: string]: unknown;
}
export interface DraftLike {
  nodes: DraftNode[];
  edges: DraftEdge[];
  [key: string]: unknown;
}

export function draftWithSavedNode<D extends DraftLike>(saved: D, current: D, nodeId: string): D | null {
  const node = current.nodes.find((n) => n.id === nodeId);
  if (!node) return null;
  const exists = saved.nodes.some((n) => n.id === nodeId);
  const savedEdgeIds = new Set(saved.edges.map((e) => e.id));
  let nodes = exists ? saved.nodes.map((n) => (n.id === nodeId ? node : n)) : [...saved.nodes, node];
  let edges = [
    ...saved.edges,
    ...current.edges.filter((e) => (e.source === nodeId || e.target === nodeId) && !savedEdgeIds.has(e.id)),
  ];
  if (node.data?.toolType === "cameras") {
    const inEditor = new Set(current.nodes.map((n) => n.id));
    const converted = new Set(
      nodes.filter((n) => n.data?.toolType === "camera" && !inEditor.has(n.id)).map((n) => n.id)
    );
    if (converted.size > 0) {
      nodes = nodes.filter((n) => !converted.has(n.id));
      edges = edges.filter((e) => !converted.has(e.source) && !converted.has(e.target));
    }
  }
  return { ...saved, nodes, edges };
}
