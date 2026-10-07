"use client";

import { MonitorPlay } from "lucide-react";
import type { EdgeDisplaySettings as Settings } from "@/lib/dashboardsApi";
import type { ProjectEdge } from "@/lib/projectEdgesApi";

interface EdgeDisplaySettingsProps {
  value?: Settings;
  edges: ProjectEdge[];
  onChange: (value: Settings) => void;
}

/**
 * "Show on Edge": the chosen Edges pull this dashboard and render it at
 * http://<edge>:9090/display from their own last 3 hours of Events.
 */
export function EdgeDisplaySettings({ value, edges, onChange }: EdgeDisplaySettingsProps) {
  const enabled = value?.enabled ?? false;
  const selected = value?.edge_ids ?? [];
  const toggleEdge = (id: string) =>
    onChange({
      enabled: true,
      edge_ids: selected.includes(id) ? selected.filter((e) => e !== id) : [...selected, id],
    });

  return (
    <div className="dropdown dropdown-end">
      <button type="button" tabIndex={0} className={`btn btn-sm ${enabled ? "btn-info btn-soft" : "btn-ghost"}`}>
        <MonitorPlay size={14} /> {enabled ? "On Edge" : "Show on Edge"}
      </button>
      <div tabIndex={0} className="dropdown-content z-20 mt-1 w-72 rounded-box border border-base-300 bg-base-100 p-3 shadow">
        <label className="flex cursor-pointer items-center justify-between gap-2">
          <span className="text-sm font-medium">Show on Edge display</span>
          <input
            type="checkbox"
            className="toggle toggle-sm toggle-info"
            checked={enabled}
            onChange={(e) => onChange({ enabled: e.target.checked, edge_ids: selected })}
          />
        </label>
        <p className="mt-1 text-xs text-base-content/60">
          Rendered on the Edge at <span className="font-mono">:9090/display</span> from its last 3 hours of Events.
          Live widgets play there.
        </p>
        {enabled && (
          <div className="mt-3 flex flex-col gap-1">
            <span className="text-xs text-base-content/60">
              Edges {selected.length === 0 && "(none picked = every Edge of the project)"}
            </span>
            {edges.length === 0 && <span className="text-xs text-base-content/40">No Edge assigned to this project.</span>}
            {edges.map((edge) => (
              <label key={edge.id} className="flex cursor-pointer items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs"
                  checked={selected.includes(edge.id)}
                  onChange={() => toggleEdge(edge.id)}
                />
                <span className="truncate">{edge.name || edge.edge_key}</span>
                <span className="font-mono text-xs text-base-content/40">{edge.edge_key}</span>
              </label>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
