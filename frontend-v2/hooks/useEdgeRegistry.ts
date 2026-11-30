"use client";

import { useCallback, useEffect, useState } from "react";
import { aiFetch } from "@/lib/aiAuth";
import {
  assignEdge,
  deleteRegistryEdge,
  listRegistryEdges,
  registerEdge,
  renameEdge,
  rotateEdgeToken,
  setEdgeAccess,
  unassignEdge,
  type RegisterEdgeInput,
  type RegistryEdge,
} from "@/lib/edgeRegistryApi";

interface ProjectOption {
  project_key: string;
  name: string;
}

/**
 * Owns the Edge Registry admin page's data: the full cross-project Edge list,
 * the project options for the assignment `<select>`, and per-edge busy state
 * so a mutation on one card doesn't disable the whole list.
 */
export function useEdgeRegistry() {
  const [edges, setEdges] = useState<RegistryEdge[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try {
      const [edgeRows, projectResponse] = await Promise.all([
        listRegistryEdges(),
        aiFetch("/projects?limit=200&offset=0"),
      ]);
      const projectBody = await projectResponse.json();
      setEdges(edgeRows);
      setProjects(Array.isArray(projectBody?.data) ? projectBody.data : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Edge Registry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(() => void load());
  }, [load]);

  const run = useCallback(
    async (edgeKey: string, action: () => Promise<unknown>) => {
      setBusyKey(edgeKey);
      setError(null);
      try {
        await action();
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Operation failed.");
      } finally {
        setBusyKey("");
      }
    },
    [load]
  );

  const assign = useCallback(
    (edgeKey: string, projectKey: string) =>
      run(edgeKey, () => (projectKey ? assignEdge(edgeKey, projectKey) : unassignEdge(edgeKey))),
    [run]
  );

  const setAccess = useCallback(
    (edgeKey: string, active: boolean) =>
      run(edgeKey, () => setEdgeAccess(edgeKey, active ? "active" : "disabled")),
    [run]
  );

  // Throws on failure (like rotateToken) so the inline editor can stay open and show the reason.
  const rename = useCallback(
    async (edgeKey: string, name: string) => {
      setBusyKey(edgeKey);
      try {
        await renameEdge(edgeKey, name);
        await load();
      } finally {
        setBusyKey("");
      }
    },
    [load]
  );

  const remove = useCallback((edgeKey: string) => run(edgeKey, () => deleteRegistryEdge(edgeKey)), [run]);

  // Rotate and register both hand back a one-time token the caller must
  // capture and display, and both throw on failure (rather than swallowing
  // into `error` the way `run` does) so their dialogs can keep themselves
  // open and show the failure inline instead of closing over a lost error.
  const rotateToken = useCallback(
    async (edgeKey: string): Promise<string> => {
      setBusyKey(edgeKey);
      try {
        const result = await rotateEdgeToken(edgeKey);
        await load();
        return result.token || "";
      } finally {
        setBusyKey("");
      }
    },
    [load]
  );

  const register = useCallback(
    async (input: RegisterEdgeInput): Promise<string> => {
      setBusyKey("register");
      try {
        const result = await registerEdge(input);
        await load();
        return result.token || "";
      } finally {
        setBusyKey("");
      }
    },
    [load]
  );

  return { edges, projects, loading, error, busyKey, assign, setAccess, rename, remove, rotateToken, register };
}
