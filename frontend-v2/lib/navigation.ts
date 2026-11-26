import type { LucideIcon } from "lucide-react";
import {
  BookOpen,
  Boxes,
  Cpu,
  Hourglass,
  Info,
  Map,
  Network,
  Package,
  Server,
  Settings,
  Users,
} from "lucide-react";

export type NavSection = "workspace" | "administration" | "system";

export interface NavItem {
  /** Route this item links to once built. */
  path: string;
  title: string;
  icon: LucideIcon;
  section: NavSection;
  /** Gates visibility to system admins — same meaning as frontend's NavItem.access. */
  adminOnly?: boolean;
  /**
   * Whether this route actually exists in frontend-v2 yet. Unbuilt items
   * render disabled with a "soon" badge instead of linking to a 404 — see
   * plan.md Phase 14 "Left" for the real build order. Flip to true as each
   * page ships; do not delete the entry, that loses the intended IA.
   */
  built?: boolean;
}

/**
 * Single source of truth for the sidebar, ported from frontend's
 * router/index.tsx (pageRouterSafety) — same three sections, same items,
 * same admin gating, so the information architecture doesn't drift between
 * the two frontends during the migration. Logout is deliberately excluded:
 * the Navbar owns it here, not the sidebar (frontend's original list had a
 * "Logout" nav item; v2 doesn't duplicate the control in two places).
 */
export const navItems: NavItem[] = [
  {
    path: "/projects",
    title: "Project",
    icon: Boxes,
    section: "workspace",
    built: true,
  },
  {
    path: "/release",
    title: "Release Management",
    icon: Hourglass,
    section: "workspace",
    built: true,
  },
  {
    path: "/monitoring",
    title: "Project & Edge Monitoring",
    icon: Network,
    section: "administration",
    adminOnly: true,
    built: true,
  },
  {
    path: "/factory-mapping",
    title: "Factory Mapping",
    icon: Map,
    section: "administration",
    built: true,
  },
  {
    path: "/manage-member",
    title: "Manage Member",
    icon: Users,
    section: "administration",
    adminOnly: true,
    built: true,
  },
  {
    path: "/admin/edge-registry",
    title: "Edge Registry",
    icon: Cpu,
    section: "administration",
    adminOnly: true,
    built: true,
  },
  {
    path: "/admin/workers",
    title: "Worker Monitor",
    icon: Server,
    section: "administration",
    adminOnly: true,
    built: true,
  },
  {
    path: "/admin/python-packages",
    title: "Python Package Registry",
    icon: Package,
    section: "administration",
    adminOnly: true,
    built: true,
  },
  {
    path: "/admin/settings",
    title: "Settings",
    icon: Settings,
    section: "administration",
    adminOnly: true,
    built: true,
  },
  {
    path: "/docs",
    title: "System Architecture",
    icon: BookOpen,
    section: "system",
    built: true,
  },
  {
    path: "/about",
    title: "About",
    icon: Info,
    section: "system",
    built: true,
  },
];

export const sectionLabels: Record<NavSection, string> = {
  workspace: "Workspace",
  administration: "Administration",
  system: "System",
};

export const navSections: NavSection[] = ["workspace", "administration", "system"];
