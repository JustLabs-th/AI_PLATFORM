import { create } from "zustand";

interface ProjectContext {
  projectKey: string;
  projectName: string;
}

interface SidebarState {
  /** null = show the main app nav; set = show that project's sub-nav instead. */
  projectContext: ProjectContext | null;
  setProjectContext: (context: ProjectContext) => void;
  clearProjectContext: () => void;
}

/**
 * Lets a project detail route (app/(app)/projects/[projectKey]/layout.tsx)
 * swap the global Sidebar's content for a project-scoped sub-nav without
 * restructuring the layout tree — Next.js layouts can't reach up and
 * replace a parent's rendered JSX, but a nested layout can push state into
 * a store the parent's Sidebar reads. Cleared on unmount by the project
 * layout, so leaving the project's routes restores the main nav.
 */
export const useSidebarStore = create<SidebarState>((set) => ({
  projectContext: null,
  setProjectContext: (context) => set({ projectContext: context }),
  clearProjectContext: () => set({ projectContext: null }),
}));
