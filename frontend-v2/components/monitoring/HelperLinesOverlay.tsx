"use client";

import { useViewport } from "@xyflow/react";
import type { HelperLines } from "@/hooks/useMonitoringDiagram";

/** Draws the alignment guides (flow coordinates) over the canvas; render inside <ReactFlow>. */
export function HelperLinesOverlay({ lines }: { lines: HelperLines }) {
  const { x, y, zoom } = useViewport();
  if (lines.vertical === undefined && lines.horizontal === undefined) return null;
  return (
    <svg className="pointer-events-none absolute inset-0 z-[4] h-full w-full">
      {lines.vertical !== undefined && (
        <line
          x1={lines.vertical * zoom + x}
          x2={lines.vertical * zoom + x}
          y1={0}
          y2="100%"
          stroke="var(--color-primary)"
          strokeWidth={1}
          strokeDasharray="4 3"
        />
      )}
      {lines.horizontal !== undefined && (
        <line
          x1={0}
          x2="100%"
          y1={lines.horizontal * zoom + y}
          y2={lines.horizontal * zoom + y}
          stroke="var(--color-primary)"
          strokeWidth={1}
          strokeDasharray="4 3"
        />
      )}
    </svg>
  );
}
