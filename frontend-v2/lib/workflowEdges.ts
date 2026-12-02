/** One Edge, one workflow: which Edges a new workflow (or a copy) can still be given. */
interface EdgeLike {
  id: string;
  access_status?: string;
}
interface WorkflowLike {
  edge_id: string | null;
  status: string;
}

/**
 * Edges of the project that no live workflow holds. A workflow list never contains archived
 * workflows, but one is skipped here anyway so an archived workflow can never block an Edge.
 * A disabled Edge is not offered either: it cannot run anything.
 */
export function freeEdges<E extends EdgeLike>(edges: E[], workflows: WorkflowLike[]): E[] {
  const taken = new Set(
    workflows.filter((w) => w.status !== "archived" && w.edge_id).map((w) => w.edge_id as string)
  );
  return edges.filter((edge) => !taken.has(edge.id) && edge.access_status !== "disabled");
}

/** How many Edge-camera nodes a draft (object or JSON string) has: what changing the Edge would reset. */
export function edgeCameraNodeCount(draft: unknown): number {
  let value = draft;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      return 0;
    }
  }
  const nodes = (value as { nodes?: unknown } | null)?.nodes;
  if (!Array.isArray(nodes)) return 0;
  return nodes.filter((node) => {
    const data = (node as { data?: { toolType?: unknown; config?: { connection_mode?: unknown } } } | null)?.data;
    return data?.toolType === "camera" && data.config?.connection_mode !== "direct_rtsp";
  }).length;
}

/** Display name of an Edge for a row or a read-only field. */
export function edgeLabel(edge: { name?: string; edge_key: string } | undefined, fallback = "—"): string {
  return edge ? edge.name || edge.edge_key : fallback;
}
