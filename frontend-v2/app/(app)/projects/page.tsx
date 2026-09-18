"use client";

import { Boxes, Cpu, FolderOpen } from "lucide-react";
import { useProjects } from "@/hooks/useProjects";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import { ProjectCard } from "@/components/projects/ProjectCard";
import { CreateProjectDialog } from "@/components/projects/CreateProjectDialog";

/**
 * Project workspace list — the real landing page behind the sidebar's
 * "Project" item (see plan.md Phase 14). Clicking a card is meant to
 * navigate into that project's own workspace (datasets, models, workflow,
 * …); that detail workspace is a separate, much larger piece of work not
 * built yet, so /projects/[key] doesn't exist yet either.
 */
export default function ProjectsPage() {
  const {
    projects,
    loading,
    error,
    datasetCounts,
    userNames,
    deviceInfo,
    likedKeys,
    create,
    remove,
    toggleLiked,
  } = useProjects();
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  const handleDelete = async (projectKey: string) => {
    const ok = await confirm(
      "Delete this project? This permanently deletes everything under it — datasets, jobs, models, and diagrams. This cannot be undone."
    );
    if (!ok) return;
    await remove(projectKey);
  };

  return (
    <main className="flex flex-1 flex-col p-6">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Projects</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <p className="text-sm font-medium text-base-content/70">Create and manage deep-learning projects.</p>
            {deviceInfo && (
              <span className="badge badge-outline gap-1.5 font-mono text-xs">
                <Cpu size={13} />
                {deviceInfo.device === "cuda" && deviceInfo.gpu_name
                  ? deviceInfo.gpu_name
                  : deviceInfo.device.toUpperCase()}
              </span>
            )}
          </div>
        </div>
        <CreateProjectDialog onCreate={create} />
      </div>

      {/* Only "Total Projects" is real data available client-side today —
          Active Models / Edge Devices / Inference Requests would need a
          cross-project aggregate endpoint that doesn't exist yet. Showing
          fabricated numbers for those would violate this app's own
          no-mock-data-without-saying-so bar (see Release page precedent in
          plan.md), so they're left out rather than faked. */}
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="card border border-base-300 bg-base-100 shadow-sm">
          <div className="card-body flex-row items-center gap-3 p-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Boxes size={22} />
            </span>
            <div>
              <p className="text-sm font-semibold text-base-content/70">Total Projects</p>
              <p className="text-3xl font-bold text-base-content">{loading ? "—" : projects.length}</p>
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="alert alert-error mb-4 text-sm">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex flex-1 items-center justify-center">
          <span className="loading loading-spinner loading-lg text-primary" />
        </div>
      ) : projects.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-base-content/50">
          <FolderOpen size={40} className="text-warning" />
          <p>No projects yet — create your first one.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {projects.map((project) => (
            <ProjectCard
              key={project.project_key}
              project={project}
              ownerName={userNames.get(project.created_by) ?? "Unknown user"}
              datasetCount={datasetCounts[project.project_key]}
              liked={likedKeys.has(project.project_key)}
              onToggleLiked={() => toggleLiked(project.project_key)}
              onDelete={() => void handleDelete(project.project_key)}
            />
          ))}
        </div>
      )}

      {confirmDialog}
    </main>
  );
}
