"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { Activity } from "lucide-react";
import { useDeployments } from "@/hooks/useDeployments";
import { useProjectEdges } from "@/hooks/useProjectEdges";
import { LiveMonitorView } from "@/components/projects/live/LiveMonitorView";

/**
 * Live Monitor — WebRTC video straight from an Edge for a running Workflow
 * deployment, with the DeepStream AI overlay (detections + zones) in AI
 * mode. Sessions go through `hooks/useCameraLivePreview.ts`.
 */
export default function LiveMonitorPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { deployments, loading, error } = useDeployments(projectKey);
  const { edges } = useProjectEdges(projectKey);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selected = deployments.find((d) => d.id === selectedId) ?? deployments[0] ?? null;
  const edge = selected ? edges.find((e) => e.id === selected.edge_id) : undefined;
  const cameras = (edge?.cameras ?? []).filter((c) => c.enabled);

  const label = (id: string) => {
    const d = deployments.find((x) => x.id === id);
    const e = d ? edges.find((x) => x.id === d.edge_id) : undefined;
    return `${e?.name || "edge"} · ${d?.status ?? ""} · ${id.slice(0, 8)}`;
  };

  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">Live Monitor</h1>
        {deployments.length > 0 && (
          <select
            className="select select-sm w-72"
            value={selected?.id ?? ""}
            onChange={(e) => setSelectedId(e.target.value)}
          >
            {deployments.map((d) => (
              <option key={d.id} value={d.id}>
                {label(d.id)}
              </option>
            ))}
          </select>
        )}
      </div>

      {error && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <span className="loading loading-spinner loading-lg text-primary" />
        </div>
      ) : !selected ? (
        <div className="flex flex-col items-center gap-2 rounded-box border border-dashed border-base-300 p-12 text-center text-base-content/50">
          <Activity size={32} className="text-base-content/25" />
          <p className="text-sm">No deployments yet.</p>
          <p className="text-xs">Deploy a Workflow to an Edge before monitoring live.</p>
        </div>
      ) : (
        <LiveMonitorView
          key={selected.id}
          projectKey={projectKey}
          deployment={selected}
          cameras={cameras}
        />
      )}
    </main>
  );
}
