"use client";

import type { ProjectEdge } from "@/lib/projectEdgesApi";
import { edgeLabel } from "@/lib/workflowEdges";

interface EdgePickerProps {
  /** Only Edges that are still free; see `freeEdges`. */
  edges: ProjectEdge[];
  value: string;
  onChange: (edgeId: string) => void;
}

/**
 * Edge choice for a new workflow, a copy, or a legacy workflow that has none. One Edge, one
 * workflow: when nothing is free it says so instead of offering an empty list.
 */
export function EdgePicker({ edges, value, onChange }: EdgePickerProps) {
  if (edges.length === 0) {
    return (
      <p role="alert" className="rounded-box border border-warning/40 bg-warning/10 p-3 text-xs">
        Every Edge of this project already has a workflow. Delete a workflow to free its Edge, or ask an
        administrator to assign another Edge to this project.
      </p>
    );
  }
  return (
    <label className="flex flex-col items-start gap-1.5">
      <span className="text-sm text-base-content/80">
        Edge <span className="text-error">*</span>
      </span>
      <select
        required
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="select w-full"
      >
        <option value="">Select a free Edge…</option>
        {edges.map((edge) => (
          <option key={edge.id} value={edge.id}>
            {edgeLabel(edge)} · {edge.status || "offline"}
          </option>
        ))}
      </select>
      <span className="text-xs text-base-content/50">
        The workflow stays on this Edge. It cannot be changed later.
      </span>
    </label>
  );
}
