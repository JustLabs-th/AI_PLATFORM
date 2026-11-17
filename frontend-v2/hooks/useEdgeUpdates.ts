"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { edgeUpdatesApi, type EdgeRelease, type EdgeUpdateOverview } from "@/lib/edgeUpdatesApi";

interface Snapshot { edgeKey: string; overview: EdgeUpdateOverview | null; releases: EdgeRelease[]; error: string }

export function useEdgeUpdates(edgeKey: string) {
  const generation = useRef(0);
  const [snapshot, setSnapshot] = useState<Snapshot>({ edgeKey: "", overview: null, releases: [], error: "" });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState({ edgeKey: "", message: "" });
  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!edgeKey) return;
    const current = generation.current;
    try {
      const [overview, releases] = await Promise.all([
        edgeUpdatesApi.overview(edgeKey, signal), edgeUpdatesApi.releases(signal),
      ]);
      if (!signal?.aborted && current === generation.current) setSnapshot({ edgeKey, overview, releases, error: "" });
    } catch (error) {
      if (!signal?.aborted && current === generation.current) setSnapshot({
        edgeKey, overview: null, releases: [], error: error instanceof Error ? error.message : "Could not load updates",
      });
    }
  }, [edgeKey]);

  useEffect(() => {
    generation.current += 1;
    const controller = new AbortController();
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try { await refresh(controller.signal); } finally { polling = false; }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 5000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [refresh]);

  const perform = useCallback(async (operation: () => Promise<unknown>) => {
    const current = generation.current;
    setBusy(true); setActionError({ edgeKey, message: "" });
    try { await operation(); await refresh(); return true; }
    catch (error) {
      if (current === generation.current) setActionError({ edgeKey, message: error instanceof Error ? error.message : "Update operation failed" });
      return false;
    }
    finally { setBusy(false); }
  }, [refresh, edgeKey]);

  return {
    overview: snapshot.edgeKey === edgeKey ? snapshot.overview : null,
    releases: snapshot.edgeKey === edgeKey ? snapshot.releases : [],
    loading: Boolean(edgeKey) && snapshot.edgeKey !== edgeKey,
    error: (actionError.edgeKey === edgeKey ? actionError.message : "") || (snapshot.edgeKey === edgeKey ? snapshot.error : ""),
    busy, perform, refresh,
  };
}
