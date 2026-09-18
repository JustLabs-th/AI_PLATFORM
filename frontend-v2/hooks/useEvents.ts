"use client";

import { useCallback, useEffect, useState } from "react";
import {
  listEventCatalog,
  listEvents,
  type EventCatalogEntry,
  type EventFilters,
  type WorkflowEvent,
} from "@/lib/eventsApi";

const PAGE_SIZE = 25;

export function useEvents(projectKey: string) {
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState<EventFilters>({});
  const [catalog, setCatalog] = useState<EventCatalogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listEvents(projectKey, {
        ...filters,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      setEvents(res.events);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load events.");
    } finally {
      setLoading(false);
    }
  }, [projectKey, filters, page]);

  useEffect(() => {
    Promise.resolve().then(() => void refresh());
  }, [refresh]);

  useEffect(() => {
    Promise.resolve().then(() =>
      listEventCatalog(projectKey)
        .then(setCatalog)
        .catch(() => setCatalog([]))
    );
  }, [projectKey]);

  const setFilter = useCallback((patch: Partial<EventFilters>) => {
    setPage(0);
    setFilters((prev) => {
      const next = { ...prev, ...patch };
      // drop empty strings so they don't become `?event_type=`
      (Object.keys(next) as (keyof EventFilters)[]).forEach((k) => {
        if (!next[k]) delete next[k];
      });
      return next;
    });
  }, []);

  return {
    events,
    total,
    page,
    pageSize: PAGE_SIZE,
    filters,
    catalog,
    loading,
    error,
    setFilter,
    setPage,
    refresh,
  };
}
