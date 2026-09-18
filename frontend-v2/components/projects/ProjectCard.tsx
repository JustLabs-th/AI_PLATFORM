"use client";

import { useState, type ComponentType } from "react";
import { useRouter } from "next/navigation";
import {
  Boxes,
  ChevronDown,
  FolderOpen,
  Heart,
  MoreVertical,
  PersonStanding,
  ScanSearch,
  Shapes,
  Tags,
  Trash2,
} from "lucide-react";
import { taskTypeLabel, type Project, type ProjectStatus, type ProjectTaskType } from "@/lib/projectsApi";

const STATUS_BADGE: Record<ProjectStatus, string> = {
  pending: "badge-warning",
  active: "badge-success",
  rejected: "badge-error",
};

// Same status colors, encoded a second way (the left accent stripe) so
// status reads from color + position at a glance, not a badge you have to
// read the text of — text label still present too, so color is never the
// only signal.
const STATUS_ACCENT: Record<ProjectStatus, string> = {
  pending: "bg-warning",
  active: "bg-success",
  rejected: "bg-error",
};

const TASK_TYPE_ICON: Record<ProjectTaskType, ComponentType<{ size?: number; className?: string }>> = {
  object_detection: ScanSearch,
  classification: Tags,
  segmentation: Shapes,
  pose: PersonStanding,
  obb: Boxes,
};

// Distinct per-owner hashing colors — deliberately outside the semantic
// palette (primary/warning/etc. all mean something specific elsewhere in
// the app); an avatar identicon needs many hues that mean nothing.
const AVATAR_HUES = [
  "bg-rose-500", "bg-orange-500", "bg-amber-500", "bg-emerald-500",
  "bg-cyan-600", "bg-sky-500", "bg-violet-500", "bg-pink-500",
];

function avatarHue(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_HUES[Math.abs(hash) % AVATAR_HUES.length];
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return iso;
  }
}

interface ProjectCardProps {
  project: Project;
  ownerName: string;
  datasetCount: number | undefined;
  liked: boolean;
  onToggleLiked: () => void;
  onDelete: () => void;
}

export function ProjectCard({
  project,
  ownerName,
  datasetCount,
  liked,
  onToggleLiked,
  onDelete,
}: ProjectCardProps) {
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const description = project.description || "No description.";
  const canExpand = description.length > 90;
  const TaskIcon = TASK_TYPE_ICON[project.task_type];

  return (
    <div className="group relative flex h-full flex-col overflow-hidden rounded-box border border-base-300 bg-base-100 transition-[transform,box-shadow,border-color] hover:-translate-y-0.5 hover:border-primary/40 hover:shadow-lg">
      {/* Status accent — see STATUS_ACCENT comment above. */}
      <div className={`absolute inset-y-0 left-0 w-1 ${STATUS_ACCENT[project.status]}`} />

      <div className="flex items-start gap-3 py-3.5 pr-2 pl-5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-field border border-primary/25 bg-primary/10 text-primary">
          <TaskIcon size={17} />
        </span>
        <div className="min-w-0 flex-1 pt-0.5">
          <p className="truncate text-base font-bold">{project.name}</p>
          <span className="badge badge-sm mt-1 border-primary/20 bg-primary/10 font-semibold text-primary">
            {taskTypeLabel(project.task_type)}
          </span>
        </div>

        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={onToggleLiked}
            aria-label={liked ? "Unlike" : "Like"}
            aria-pressed={liked}
            className="btn btn-ghost btn-square btn-xs"
          >
            <Heart size={14} className={liked ? "fill-rose-500 text-rose-500" : "text-base-content/35"} />
          </button>

          <div className="dropdown dropdown-end">
            <button
              type="button"
              tabIndex={0}
              aria-label={`Actions for ${project.name}`}
              className="btn btn-ghost btn-square btn-xs text-base-content/35"
            >
              <MoreVertical size={14} />
            </button>
            <ul className="menu dropdown-content z-10 w-40 rounded-box border border-base-300 bg-base-100 p-1 shadow-lg">
              <li>
                <button type="button" onClick={onDelete} className="text-error">
                  <Trash2 size={14} /> Delete
                </button>
              </li>
            </ul>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={() => router.push(`/projects/${project.project_key}`)}
        className="flex-1 px-5 pb-1 text-left"
      >
        <p className={`text-sm font-medium text-base-content/75 ${expanded ? "" : "line-clamp-2"}`}>{description}</p>
      </button>

      <div className="mt-auto flex items-center justify-between gap-2 border-t border-base-300 px-5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[0.65rem] font-bold text-white ${avatarHue(project.created_by || project.project_key)}`}
          >
            {ownerName.charAt(0).toUpperCase()}
          </span>
          <span className="truncate text-sm font-medium text-base-content/70">
            {ownerName} &middot; {formatDate(project.created_at)}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden items-center gap-1 text-xs font-medium text-base-content/50 sm:flex">
            <FolderOpen size={13} className="text-warning" />
            {datasetCount ?? "—"}
          </span>
          <span className={`badge badge-sm capitalize ${STATUS_BADGE[project.status]}`}>
            {project.status}
          </span>
          {canExpand && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-label={expanded ? "Show less" : "Show more"}
              className="btn btn-ghost btn-square btn-xs"
            >
              <ChevronDown size={14} className={`transition-transform ${expanded ? "rotate-180" : ""}`} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
