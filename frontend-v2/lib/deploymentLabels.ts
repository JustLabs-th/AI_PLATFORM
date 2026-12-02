// Pure display helpers for the Deploy Status list. No imports on purpose, so they are unit-testable.

interface EdgeLike {
  name?: string | null;
  edge_key?: string | null;
}

/**
 * The label for the Edge a deployment targets. The project's Edge list holds live Edges only, so a deployment
 * can outlive its Edge (it was removed from the registry); say so instead of printing a raw UUID.
 */
export function deploymentEdgeLabel(edge: EdgeLike | undefined, edgeId: string): string {
  const name = edge?.name?.trim() || edge?.edge_key?.trim();
  return name || `Removed Edge (${edgeId.slice(0, 8)})`;
}

export function relativeTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const diffMin = Math.round((now - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}
