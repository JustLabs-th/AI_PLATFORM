"use client";

import { useEffect, useState } from "react";
import { getProjectByKey, type Project } from "@/lib/projectsApi";

/** Fetches one project by key — used by the project detail layout (header/sidebar name) and Overview page. */
export function useProject(projectKey: string) {
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    // Deferred to a microtask so the setLoading(true)/setError(null) reset
    // below runs in a callback rather than synchronously in the effect body
    // (react-hooks/set-state-in-effect) — same house pattern as
    // hooks/useProjects.ts's refresh() call; see its comment for why this
    // is equivalent, not just a lint workaround.
    Promise.resolve().then(() => {
      if (cancelled) return;
      setLoading(true);
      setError(null);
      getProjectByKey(projectKey)
        .then((p) => {
          if (!cancelled) setProject(p);
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load project.");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    });

    return () => {
      cancelled = true;
    };
  }, [projectKey]);

  return { project, loading, error };
}
