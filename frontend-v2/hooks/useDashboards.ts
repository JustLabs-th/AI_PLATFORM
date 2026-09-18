"use client";

import { useCallback, useEffect, useState } from "react";
import {
  cloneDefinition,
  createDashboard,
  deleteDashboard,
  listDashboards,
  updateDashboard,
  type DashboardDefinition,
  type ProjectDashboard,
} from "@/lib/dashboardsApi";
import { listEventCatalog, type EventCatalogEntry } from "@/lib/eventsApi";

export function useDashboards(projectKey: string) {
  const [dashboards, setDashboards] = useState<ProjectDashboard[]>([]);
  const [catalog, setCatalog] = useState<EventCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [items, entries] = await Promise.all([
        listDashboards(projectKey),
        listEventCatalog(projectKey).catch(() => [] as EventCatalogEntry[]),
      ]);
      setDashboards(items);
      setCatalog(entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboards.");
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    Promise.resolve().then(() => void refresh());
  }, [refresh]);

  const create = useCallback(
    async (input: { name: string; description: string }) => {
      const created = await createDashboard(projectKey, {
        ...input,
        definition: cloneDefinition(),
      });
      setDashboards((prev) => [created, ...prev]);
      return created;
    },
    [projectKey]
  );

  const save = useCallback(
    async (id: string, input: { name: string; description: string; definition: DashboardDefinition }) => {
      const updated = await updateDashboard(projectKey, id, input);
      setDashboards((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      return updated;
    },
    [projectKey]
  );

  const remove = useCallback(
    async (id: string) => {
      await deleteDashboard(projectKey, id);
      setDashboards((prev) => prev.filter((d) => d.id !== id));
    },
    [projectKey]
  );

  return { dashboards, catalog, loading, error, refresh, create, save, remove };
}
