"use client";

import { useCallback, useEffect, useState } from "react";
import { listDeployments, type WorkflowDeployment } from "@/lib/deploymentsApi";

const REFRESH_MS = 15_000;

export function useDeployments(projectKey: string) {
  const [deployments, setDeployments] = useState<WorkflowDeployment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setDeployments(await listDeployments(projectKey));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load deployments.");
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    Promise.resolve().then(() => void refresh());
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  return { deployments, loading, error, refresh };
}
