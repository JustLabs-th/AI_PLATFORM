"use client";

import { useCallback, useEffect, useState } from "react";
import { createLabel, deleteLabel, listLabels, updateLabel, type Label } from "@/lib/labelsApi";

export function useLabels(projectKey: string) {
  const [labels, setLabels] = useState<Label[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setLabels(await listLabels(projectKey));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load labels.");
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    // Deferred to a microtask — see hooks/useProjects.ts's comment on the
    // same pattern (react-hooks/set-state-in-effect).
    Promise.resolve().then(() => void refresh());
  }, [refresh]);

  const create = useCallback(
    async (input: { name: string; color: string }) => {
      const label = await createLabel(projectKey, input);
      // New labels append — list order is the model's class index mapping,
      // so a new label must not shift any existing label's position.
      setLabels((prev) => [...prev, label]);
      return label;
    },
    [projectKey]
  );

  const update = useCallback(
    async (labelId: string, input: { name: string; color: string }) => {
      const updated = await updateLabel(projectKey, labelId, input);
      setLabels((prev) => prev.map((l) => (l.id === labelId ? updated : l)));
      return updated;
    },
    [projectKey]
  );

  const remove = useCallback(
    async (labelId: string) => {
      await deleteLabel(projectKey, labelId);
      setLabels((prev) => prev.filter((l) => l.id !== labelId));
    },
    [projectKey]
  );

  return { labels, loading, error, refresh, create, update, remove };
}
