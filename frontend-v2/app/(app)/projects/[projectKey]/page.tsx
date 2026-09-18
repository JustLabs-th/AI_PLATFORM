"use client";

import { useParams } from "next/navigation";
import { CalendarDays, User } from "lucide-react";
import { useProject } from "@/hooks/useProject";
import { taskTypeLabel, type ProjectStatus } from "@/lib/projectsApi";

const STATUS_BADGE: Record<ProjectStatus, string> = {
  pending: "badge-warning",
  active: "badge-success",
  rejected: "badge-error",
};

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  } catch {
    return iso;
  }
}

export default function ProjectOverviewPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { project, loading, error } = useProject(projectKey);

  if (loading) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <span className="loading loading-spinner loading-lg text-primary" />
      </main>
    );
  }

  if (error || !project) {
    return (
      <main className="flex flex-1 items-center justify-center p-8">
        <div role="alert" className="alert alert-error max-w-md text-sm">
          <span>{error ?? "Project not found."}</span>
        </div>
      </main>
    );
  }

  return (
    <main className="flex flex-1 flex-col gap-6 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight">{project.name}</h1>
            <span className={`badge capitalize ${STATUS_BADGE[project.status]}`}>
              {project.status}
            </span>
          </div>
          <p className="mt-1 font-mono text-xs text-base-content/45">{project.project_key}</p>
        </div>
        <span className="badge badge-outline font-mono text-xs">
          {taskTypeLabel(project.task_type)}
        </span>
      </div>

      <div className="rounded-box border border-base-300 bg-base-100 p-5">
        <h2 className="mb-2 text-sm font-semibold text-base-content/70">Description</h2>
        <p className="text-sm whitespace-pre-wrap text-base-content/70">
          {project.description || "No description."}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-box border border-base-300 bg-base-100 p-4">
          <p className="mb-1 flex items-center gap-1.5 font-mono text-[0.65rem] tracking-wide text-base-content/45 uppercase">
            <User size={12} /> Department
          </p>
          <p className="text-sm font-medium">{project.department}</p>
        </div>
        <div className="rounded-box border border-base-300 bg-base-100 p-4">
          <p className="mb-1 flex items-center gap-1.5 font-mono text-[0.65rem] tracking-wide text-base-content/45 uppercase">
            <CalendarDays size={12} /> Created
          </p>
          <p className="text-sm font-medium">{formatDate(project.created_at)}</p>
        </div>
        <div className="rounded-box border border-base-300 bg-base-100 p-4">
          <p className="mb-1 flex items-center gap-1.5 font-mono text-[0.65rem] tracking-wide text-base-content/45 uppercase">
            <CalendarDays size={12} /> Last updated
          </p>
          <p className="text-sm font-medium">{formatDate(project.updated_at)}</p>
        </div>
      </div>
    </main>
  );
}
