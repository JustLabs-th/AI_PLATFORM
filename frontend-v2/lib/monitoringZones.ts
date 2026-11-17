/**
 * Diagram geometry and stacking - pure, so it can be unit tested.
 */
import type { Node } from "@xyflow/react";
import type { Rect } from "./monitoringHelperLines";

type DiagramNode = Node<Record<string, unknown>>;

const DEFAULT_SIZE = { width: 230, height: 60 };

export function rectOf(node: DiagramNode): Rect {
  const style = node.style as { width?: unknown; height?: unknown } | undefined;
  return {
    x: node.position.x,
    y: node.position.y,
    width: node.measured?.width ?? node.width ?? (typeof style?.width === "number" ? style.width : DEFAULT_SIZE.width),
    height: node.measured?.height ?? node.height ?? (typeof style?.height === "number" ? style.height : DEFAULT_SIZE.height),
  };
}

/**
 * Stacking for display: Project Zones always sit behind every other node,
 * even while selected or dragged (React Flow would otherwise lift a selected
 * node above the rest and hide what is drawn on the zone).
 */
export const ZONE_Z_INDEX = -10;
export const NODE_Z_INDEX = 10;

export function layerOf(node: DiagramNode): number {
  return node.type === "zone" ? ZONE_Z_INDEX : Math.max(NODE_Z_INDEX, node.zIndex ?? NODE_Z_INDEX);
}
