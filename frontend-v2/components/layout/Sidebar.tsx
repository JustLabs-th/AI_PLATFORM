"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, ChevronsLeft, ChevronsRight } from "lucide-react";
import type { ComponentType } from "react";
import { navItems, navSections, sectionLabels } from "@/lib/navigation";
import { projectNavItems, projectSectionPath } from "@/lib/projectNavigation";
import { useSidebarCollapsed } from "@/hooks/useSidebarCollapsed";
import { useStoredUser } from "@/hooks/useStoredUser";
import { useSidebarStore } from "@/lib/sidebarStore";

/**
 * Sidebar navigation for authenticated pages. Lives inside the drawer in
 * app/(app)/layout.tsx: permanently visible from the `lg` breakpoint up, a
 * slide-in overlay below it.
 *
 * Swaps to a project-scoped sub-nav (10 sections replacing the tabs
 * `frontend`'s project detail page used) whenever a project detail route
 * is mounted — see lib/sidebarStore.ts for why a store, not props, drives
 * this swap. It *replaces* the main nav rather than sitting alongside it,
 * per the same drill-down pattern GitHub uses switching from org nav to
 * repo nav; a "Back to Projects" row at the top is the way out.
 *
 * `collapsed` (icon-only) is a desktop-only concept — collapsing a mobile
 * overlay you just opened to reach would defeat the point of opening it.
 * That's why every label/section-heading below is hidden with a `lg:hidden`
 * *class* when collapsed, never removed from the JSX with `{!collapsed &&
 * ...}` — a JS conditional has no notion of viewport width, so it would
 * hide labels on mobile too the moment `collapsed` was ever toggled true on
 * desktop (localStorage-persisted state carries across viewport sizes).
 */
export function Sidebar() {
  const pathname = usePathname();
  const { collapsed, toggle } = useSidebarCollapsed();
  const user = useStoredUser();
  const isAdmin = user?.is_system_admin ?? false;
  const projectContext = useSidebarStore((state) => state.projectContext);

  return (
    <aside
      className={`flex h-full min-h-full flex-col border-r border-base-300 bg-base-100 ${
        collapsed ? "w-72 lg:w-[76px]" : "w-72"
      } transition-[width] duration-200`}
    >
      {projectContext ? (
        <ProjectNav
          projectKey={projectContext.projectKey}
          projectName={projectContext.projectName}
          pathname={pathname}
          collapsed={collapsed}
        />
      ) : (
        <MainNav pathname={pathname} collapsed={collapsed} isAdmin={isAdmin} />
      )}

      <button
        type="button"
        onClick={toggle}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        className="hidden items-center gap-2 border-t border-base-300 px-4 py-3 text-sm text-base-content/60 hover:bg-base-200 hover:text-base-content lg:flex"
      >
        {collapsed ? <ChevronsRight size={16} /> : <ChevronsLeft size={16} />}
        <span className={collapsed ? "lg:hidden" : ""}>Collapse</span>
      </button>
    </aside>
  );
}

function MainNav({
  pathname,
  collapsed,
  isAdmin,
}: {
  pathname: string;
  collapsed: boolean;
  isAdmin: boolean;
}) {
  return (
    <nav className="flex-1 overflow-y-auto py-4" aria-label="Primary">
      {navSections.map((section) => {
        const items = navItems.filter(
          (item) => item.section === section && (!item.adminOnly || isAdmin)
        );
        if (items.length === 0) return null;

        return (
          <div key={section} className="mb-5 px-3">
            <p
              className={`mb-1.5 px-2 text-xs font-bold tracking-wide text-base-content/60 uppercase ${
                collapsed ? "lg:hidden" : ""
              }`}
            >
              {sectionLabels[section]}
            </p>
            <ul className="flex flex-col gap-0.5">
              {items.map((item) => (
                <SidebarRow
                  key={item.path}
                  path={item.path}
                  title={item.title}
                  icon={item.icon}
                  built={item.built ?? false}
                  active={pathname === item.path}
                  collapsed={collapsed}
                />
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

function ProjectNav({
  projectKey,
  projectName,
  pathname,
  collapsed,
}: {
  projectKey: string;
  projectName: string;
  pathname: string;
  collapsed: boolean;
}) {
  return (
    <nav className="flex-1 overflow-y-auto py-4" aria-label="Project">
      <div className="mb-4 px-3">
        <Link
          href="/projects"
          title="Back to Projects"
          className="flex items-center gap-2 rounded-field px-2.5 py-2 text-sm text-base-content/60 hover:bg-base-200 hover:text-base-content"
        >
          <ArrowLeft size={16} className="shrink-0" />
          <span className={collapsed ? "lg:hidden" : ""}>Back to Projects</span>
        </Link>
        <p
          title={projectName}
          className={`mt-2 truncate px-2.5 text-sm font-semibold ${collapsed ? "lg:hidden" : ""}`}
        >
          {projectName}
        </p>
      </div>

      <ul className="flex flex-col gap-0.5 px-3">
        {projectNavItems.map((item) => {
          const path = projectSectionPath(projectKey, item.segment);
          return (
            <SidebarRow
              key={item.segment || "overview"}
              path={path}
              title={item.title}
              icon={item.icon}
              built={item.built}
              active={pathname === path}
              collapsed={collapsed}
            />
          );
        })}
      </ul>
    </nav>
  );
}

interface SidebarRowProps {
  path: string;
  title: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  built: boolean;
  active: boolean;
  collapsed: boolean;
}

function SidebarRow({ path, title, icon: Icon, built, active, collapsed }: SidebarRowProps) {
  const rowClasses = `flex min-h-11 items-center gap-3 rounded-field px-2.5 py-2 text-sm font-semibold ${
    collapsed ? "lg:justify-center" : ""
  }`;
  const labelClasses = `min-w-0 flex-1 truncate ${collapsed ? "lg:hidden" : ""}`;

  if (!built) {
    return (
      <li>
        <div
          className={`${rowClasses} cursor-not-allowed text-base-content/35`}
          aria-disabled="true"
          title={title}
        >
          <Icon size={18} className="shrink-0" />
          <span className={labelClasses}>{title}</span>
          <span
            className={`badge badge-ghost badge-xs shrink-0 font-mono ${
              collapsed ? "lg:hidden" : ""
            }`}
          >
            soon
          </span>
        </div>
      </li>
    );
  }

  return (
    <li>
      <Link
        href={path}
        title={title}
        className={`${rowClasses} ${
          active
            ? "bg-primary/10 font-bold text-primary"
            : "text-base-content/80 hover:bg-base-200 hover:text-base-content"
        }`}
      >
        <Icon size={18} className="shrink-0" />
        <span className={labelClasses}>{title}</span>
      </Link>
    </li>
  );
}

