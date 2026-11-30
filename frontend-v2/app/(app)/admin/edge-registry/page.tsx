"use client";

import { useMemo, useState } from "react";
import { Cpu } from "lucide-react";
import { AdminGuard } from "@/components/auth/AdminGuard";
import { EdgeCard } from "@/components/admin/edge-registry/EdgeCard";
import { EdgeUpdatePanel } from "@/components/admin/edge-registry/EdgeUpdatePanel";
import { RegisterEdgeDialog } from "@/components/admin/edge-registry/RegisterEdgeDialog";
import { TokenDialog } from "@/components/admin/edge-registry/TokenDialog";
import { useEdgeRegistry } from "@/hooks/useEdgeRegistry";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";

export default function EdgeRegistryPage() {
  const { edges, projects, loading, error, busyKey, assign, setAccess, rename, remove, rotateToken, register } =
    useEdgeRegistry();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [search, setSearch] = useState("");
  const [token, setToken] = useState("");

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return edges;
    return edges.filter((edge) =>
      [edge.name, edge.edge_key, edge.edge_model, edge.serial_number, edge.project_name].some((value) =>
        String(value || "").toLowerCase().includes(query)
      )
    );
  }, [edges, search]);

  const handleRotate = async (edgeKey: string) => {
    if (!(await confirm(`Rotate token for this Edge? The current token will stop working immediately.`))) {
      return;
    }
    const next = await rotateToken(edgeKey);
    if (next) setToken(next);
  };

  const handleDelete = async (edgeKey: string) => {
    if (!(await confirm(`Delete this Edge from the registry? This cannot be undone.`))) return;
    await remove(edgeKey);
  };

  return (
    <AdminGuard>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 overflow-y-auto p-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-semibold">
              <Cpu size={18} className="text-primary" />
              Edge Registry
            </h1>
            <p className="text-sm text-base-content/60">
              Register hardware centrally, control access, and assign each Edge to a project.
            </p>
          </div>
          <RegisterEdgeDialog
            projects={projects}
            busy={busyKey === "register"}
            onRegister={register}
            onRegistered={setToken}
          />
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name, key, model, serial number, or project"
          className="input w-full"
        />

        {error && (
          <div role="alert" className="alert alert-error">
            <span className="text-sm">{error}</span>
          </div>
        )}

        {loading ? (
          <div className="flex flex-1 items-center justify-center py-16">
            <span className="loading loading-spinner loading-lg text-primary" />
          </div>
        ) : filtered.length === 0 ? (
          <div role="alert" className="alert alert-info">
            <span className="text-sm">No Edge devices match this view.</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {filtered.map((edge) => (
              <EdgeCard
                key={edge.id}
                edge={edge}
                projects={projects}
                busy={busyKey === edge.edge_key}
                onAssign={assign}
                onSetAccess={setAccess}
                onRename={rename}
                onRotateToken={handleRotate}
                onDelete={handleDelete}
              />
            ))}
          </div>
        )}

        <EdgeUpdatePanel edges={edges} />
        <TokenDialog token={token} onClose={() => setToken("")} />
        {confirmDialog}
      </main>
    </AdminGuard>
  );
}
