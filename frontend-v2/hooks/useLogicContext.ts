"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getLogicContext, type LogicDescription } from "@/lib/workflowApi";

/**
 * What logic generation relies on for the **saved** draft. Call `refresh()`
 * after every save so the panel and the AI-coding-guide prompt follow the
 * Node Setup the generator will actually read.
 */
export function useLogicContext(projectKey: string, workflowKey: string) {
  const [description, setDescription] = useState<LogicDescription | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    try {
      const next = await getLogicContext(projectKey, workflowKey);
      if (id !== requestId.current) return;
      setDescription(next);
      setError(null);
    } catch (err) {
      if (id !== requestId.current) return;
      setError(err instanceof Error ? err.message : "Failed to load the logic context.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [projectKey, workflowKey]);

  useEffect(() => {
    // microtask-deferred initial load — see hooks/useProjects.ts's note.
    Promise.resolve().then(() => void refresh());
    const requests = requestId;
    return () => {
      requests.current++; // drop any in-flight response after unmount
    };
  }, [refresh]);

  return { description, loading, error, refresh };
}
