/**
 * Copy / paste of diagram selections - pure, so it can be unit tested.
 * Edges are copied only when both of their ends are in the selection.
 */
import type { Edge, Node } from "@xyflow/react";

type DiagramNode = Node<Record<string, unknown>>;

export interface DiagramClipboard {
  nodes: DiagramNode[];
  edges: Edge[];
}

/** How far each successive paste lands from the original, in flow units. */
export const PASTE_OFFSET = 40;

export function copySelection(nodes: readonly DiagramNode[], edges: readonly Edge[]): DiagramClipboard | null {
  const picked = nodes.filter((n) => n.selected);
  if (picked.length === 0) return null;
  const ids = new Set(picked.map((n) => n.id));
  // structuredClone so later edits to the diagram don't change what was copied.
  return {
    nodes: picked.map((n) => structuredClone({ ...n, selected: false })),
    edges: edges
      .filter((e) => ids.has(e.source) && ids.has(e.target))
      .map((e) => structuredClone({ ...e, selected: false })),
  };
}

/**
 * New nodes/edges for one paste: fresh ids (keeping the "asset:" / "zone:"
 * prefix), positions shifted by `PASTE_OFFSET * pasteCount`, edges rewired to
 * the new nodes, and everything pasted marked selected.
 */
export function pasteClipboard(
  clip: DiagramClipboard,
  pasteCount: number,
  newId: () => string
): DiagramClipboard {
  const shift = PASTE_OFFSET * Math.max(1, pasteCount);
  const idMap = new Map<string, string>();
  const nodes = clip.nodes.map((n) => {
    const prefix = n.id.includes(":") ? n.id.slice(0, n.id.indexOf(":") + 1) : "";
    const id = `${prefix}${newId()}`;
    idMap.set(n.id, id);
    return {
      ...structuredClone(n),
      id,
      position: { x: n.position.x + shift, y: n.position.y + shift },
      selected: true,
    };
  });
  const edges = clip.edges.map((e) => ({
    ...structuredClone(e),
    id: `edge:${newId()}`,
    source: idMap.get(e.source) ?? e.source,
    target: idMap.get(e.target) ?? e.target,
    selected: false,
  }));
  return { nodes, edges };
}
