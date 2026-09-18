"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { Cpu } from "lucide-react";
import { useProjectEdges } from "@/hooks/useProjectEdges";
import { EdgeCard } from "@/components/projects/edge/EdgeCard";
import { EdgePropertiesDialog } from "@/components/projects/edge/EdgePropertiesDialog";
import type { ProjectEdge } from "@/lib/projectEdgesApi";

/**
 * Edge — read-only monitoring of the Edge devices a system admin has
 * assigned to this project (assign/register/rotate/delete live in the
 * admin Edge Registry, matching `frontend`'s EdgeTab). Auto-refreshes
 * every 12s.
 */
export default function ProjectEdgePage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { edges, loading, error } = useProjectEdges(projectKey);
  const [propertiesEdge, setPropertiesEdge] = useState<ProjectEdge | null>(null);

  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <div>
        <h1 className="text-lg font-semibold">Edge Devices</h1>
        <p className="text-sm text-base-content/50">
          Edge devices a system administrator has assigned to this project.
        </p>
      </div>

      {error && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{error}</span>
        </div>
      )}

      {loading && edges.length === 0 ? (
        <div className="flex justify-center py-16">
          <span className="loading loading-spinner loading-lg text-primary" />
        </div>
      ) : edges.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-box border border-dashed border-base-300 p-12 text-center text-base-content/50">
          <Cpu size={32} className="text-base-content/25" />
          <p className="text-sm">No Edge devices are assigned to this project.</p>
          <p className="text-xs">Ask a system administrator to assign one from the Edge Registry.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {edges.map((edge) => (
            <EdgeCard key={edge.id} edge={edge} onProperties={() => setPropertiesEdge(edge)} />
          ))}
        </div>
      )}

      <EdgePropertiesDialog
        projectKey={projectKey}
        edge={propertiesEdge}
        onClose={() => setPropertiesEdge(null)}
      />
    </main>
  );
}
