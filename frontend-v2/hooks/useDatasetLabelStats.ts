"use client";

import { useEffect, useState } from "react";
import { getDatasetLabelStats, type DatasetLabelStats } from "@/lib/imagesApi";

/**
 * Dataset-wide object counts per label. Re-fetched whenever `annotations` or
 * `images` change identity (a save, an auto-label run, an upload or delete),
 * keeping the last result on screen meanwhile.
 */
export function useDatasetLabelStats(datasetId: string, annotations: unknown, images: unknown) {
  const [stats, setStats] = useState<DatasetLabelStats | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(async () => {
      try {
        const next = await getDatasetLabelStats(datasetId);
        if (!cancelled) {
          setStats(next);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load label counts.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [datasetId, annotations, images]);

  return { stats, error };
}
