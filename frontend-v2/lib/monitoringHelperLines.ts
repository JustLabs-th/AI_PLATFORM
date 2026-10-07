/**
 * Alignment guides for the monitoring diagram — pure, so it can be unit tested.
 * While a node is dragged, its left/center/right and top/middle/bottom are
 * compared with every other node's; the closest match within `threshold`
 * (flow units) snaps the node onto it and reports the guide line to draw.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface GuideSnap {
  x: number;
  y: number;
  /** Flow-space x of a vertical guide line, when aligned horizontally. */
  vertical?: number;
  /** Flow-space y of a horizontal guide line, when aligned vertically. */
  horizontal?: number;
}

export const GUIDE_THRESHOLD = 8;

function anchors(start: number, size: number): number[] {
  return [start, start + size / 2, start + size];
}

/** Best offset to move `moving` anchors onto any `target` anchor, or null if none is close enough. */
function bestOffset(moving: number[], targets: number[], threshold: number): { offset: number; line: number } | null {
  let best: { offset: number; line: number } | null = null;
  for (const m of moving) {
    for (const t of targets) {
      const offset = t - m;
      if (Math.abs(offset) <= threshold && (!best || Math.abs(offset) < Math.abs(best.offset))) {
        best = { offset, line: t };
      }
    }
  }
  return best;
}

export function snapToGuides(moving: Rect, others: readonly Rect[], threshold = GUIDE_THRESHOLD): GuideSnap {
  const xs = others.flatMap((o) => anchors(o.x, o.width));
  const ys = others.flatMap((o) => anchors(o.y, o.height));
  const bx = bestOffset(anchors(moving.x, moving.width), xs, threshold);
  const by = bestOffset(anchors(moving.y, moving.height), ys, threshold);
  return {
    x: moving.x + (bx?.offset ?? 0),
    y: moving.y + (by?.offset ?? 0),
    vertical: bx?.line,
    horizontal: by?.line,
  };
}
