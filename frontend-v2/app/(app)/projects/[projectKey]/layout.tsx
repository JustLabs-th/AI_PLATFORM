"use client";

import { useEffect } from "react";
import { useParams } from "next/navigation";
import { useSidebarStore } from "@/lib/sidebarStore";
import { useProject } from "@/hooks/useProject";

/**
 * Pushes this project into the sidebar store on mount (see
 * lib/sidebarStore.ts) so the global Sidebar swaps to the project's
 * 10-section sub-nav, and clears it on unmount/key change so leaving
 * restores the main nav. Renders its own loading/error state for the name
 * lookup; each page under this layout fetches full project detail itself
 * (Overview needs the whole record; a placeholder section needs none of
 * it) rather than threading it down from here.
 */
export default function ProjectDetailLayout({ children }: { children: React.ReactNode }) {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { project } = useProject(projectKey);
  const setProjectContext = useSidebarStore((state) => state.setProjectContext);
  const clearProjectContext = useSidebarStore((state) => state.clearProjectContext);

  useEffect(() => {
    setProjectContext({ projectKey, projectName: project?.name ?? projectKey });
    return () => clearProjectContext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey, project?.name]);

  return <>{children}</>;
}
