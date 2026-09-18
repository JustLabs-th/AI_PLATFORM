"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  countProjectDatasets,
  createProject,
  deleteProject,
  getPrimaryDeviceInfo,
  listAllUserNames,
  listProjects,
  type DeviceInfo,
  type Project,
  type ProjectTaskType,
} from "@/lib/projectsApi";

const LIKED_KEY = "projectsLikedKeys";

// Read via useSyncExternalStore (not useState+useEffect) so the localStorage
// read is hydration-safe without a manual "mounted" flag, and cached by the
// raw string so repeated reads return the same Set reference when nothing
// changed — useSyncExternalStore requires that or it re-renders forever
// ("The result of getSnapshot should be cached to avoid an infinite loop"),
// the same bug already hit and fixed once in useStoredUser.ts.
let cachedRaw: string | null | undefined;
let cachedKeys: Set<string> = new Set();

function getSnapshot(): Set<string> {
  const raw = localStorage.getItem(LIKED_KEY);
  if (raw === cachedRaw) return cachedKeys;
  cachedRaw = raw;
  try {
    cachedKeys = new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    cachedKeys = new Set();
  }
  return cachedKeys;
}

// Must be referentially stable across calls, same requirement as
// getSnapshot above — a fresh `new Set()` every call reads as "the store
// changed" to useSyncExternalStore and infinite-loops.
const EMPTY_KEYS: Set<string> = new Set();
function getServerSnapshot(): Set<string> {
  return EMPTY_KEYS;
}

const listeners = new Set<() => void>();
function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  return () => listeners.delete(onStoreChange);
}

function saveLikedKeys(keys: Set<string>) {
  try {
    localStorage.setItem(LIKED_KEY, JSON.stringify(Array.from(keys)));
  } catch {
    // best-effort — localStorage may be unavailable (private mode, quota)
  }
  listeners.forEach((listener) => listener());
}

/**
 * Owns the Project list page's data: the project list itself, per-project
 * dataset counts (fetched in the background, one call per project, so they
 * don't hold up the initial list), owner display names, the GPU device
 * badge, and the purely-client "favorite" flag (localStorage only — the
 * backend has no such field).
 */
export function useProjects() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [datasetCounts, setDatasetCounts] = useState<Record<string, number>>({});
  const [userNames, setUserNames] = useState<Map<string, string>>(new Map());
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const likedKeys = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const fetchDatasetCounts = useCallback((list: Project[]) => {
    list.forEach((project) => {
      countProjectDatasets(project.project_key)
        .then((count) => {
          setDatasetCounts((prev) => ({ ...prev, [project.project_key]: count }));
        })
        .catch(() => {
          // best-effort — that card just shows no dataset count
        });
    });
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listProjects();
      setProjects(list);
      fetchDatasetCounts(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load projects.");
    } finally {
      setLoading(false);
    }
  }, [fetchDatasetCounts]);

  useEffect(() => {
    listAllUserNames().then(setUserNames).catch(() => {});
    getPrimaryDeviceInfo().then(setDeviceInfo).catch(() => {});
    // Deferred to a microtask so `refresh`'s setLoading(true) — its first
    // statement — runs in a callback rather than synchronously in the
    // effect body (react-hooks/set-state-in-effect); same outcome, just not
    // in the same tick as the effect itself.
    Promise.resolve().then(() => void refresh());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const create = useCallback(
    async (input: { name: string; description: string; taskType: ProjectTaskType }) => {
      const project = await createProject(input);
      setProjects((prev) => [project, ...prev]);
      return project;
    },
    []
  );

  const remove = useCallback(async (projectKey: string) => {
    await deleteProject(projectKey);
    setProjects((prev) => prev.filter((p) => p.project_key !== projectKey));
  }, []);

  const toggleLiked = useCallback((projectKey: string) => {
    const next = new Set(getSnapshot());
    if (next.has(projectKey)) next.delete(projectKey);
    else next.add(projectKey);
    saveLikedKeys(next);
  }, []);

  return {
    projects,
    loading,
    error,
    datasetCounts,
    userNames,
    deviceInfo,
    likedKeys,
    refresh,
    create,
    remove,
    toggleLiked,
  };
}
