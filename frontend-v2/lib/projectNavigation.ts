import {
  Activity,
  BarChart3,
  Database,
  History,
  Info,
  Layers,
  Network,
  Users,
  Workflow,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export interface ProjectNavItem {
  /** Path segment under /projects/[projectKey]/ — "" means the index page itself. */
  segment: string;
  title: string;
  icon: LucideIcon;
  built: boolean;
}

/**
 * The project detail workspace's sections — ported from `frontend`'s
 * `/index/ai-initiative/[project_key]` tabs, rendered as a sub-sidebar
 * instead of tabs (see plan.md Phase 14). "Overview" and "Datasets" are
 * real pages; the rest render ComingSoonSection until each is built as its
 * own substantial feature area.
 *
 * `frontend` had Datasets and Labels as separate tabs; merged into one
 * "Datasets" section here (2026-09-09, user request) — a project's Label
 * set (`{project_id, name, color}`, project-scoped) exists to annotate
 * dataset images with, so managing both together matches how they're
 * actually used, not just a navigation-count reduction. "Datasets" as
 * shipped is dataset/label *management* (create/list/delete a dataset,
 * the shared label palette) — uploading images into a dataset and the
 * annotation canvas that actually uses these labels are separate, larger
 * pieces of work, still unbuilt.
 */
export const projectNavItems: ProjectNavItem[] = [
  { segment: "", title: "Overview", icon: Info, built: true },
  { segment: "datasets", title: "Datasets", icon: Database, built: true },
  { segment: "models", title: "Model Versions", icon: Layers, built: true },
  { segment: "workflow", title: "Workflow", icon: Workflow, built: true },
  { segment: "edge", title: "Edge", icon: Network, built: true },
  { segment: "events", title: "Event History", icon: History, built: true },
  { segment: "dashboards", title: "Dashboards", icon: BarChart3, built: true },
  { segment: "members", title: "Members", icon: Users, built: true },
  { segment: "live", title: "Live Monitor", icon: Activity, built: true },
];

export function projectSectionPath(projectKey: string, segment: string): string {
  return segment ? `/projects/${projectKey}/${segment}` : `/projects/${projectKey}`;
}
