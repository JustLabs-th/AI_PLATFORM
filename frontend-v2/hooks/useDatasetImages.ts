"use client";

import { useCallback, useEffect, useState } from "react";
import { deleteImage, listImages, uploadImage, type DatasetImage } from "@/lib/imagesApi";

export function useDatasetImages(datasetId: string) {
  const [images, setImages] = useState<DatasetImage[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { images: list, total: count } = await listImages(datasetId);
      setImages(list);
      setTotal(count);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load images.");
    } finally {
      setLoading(false);
    }
  }, [datasetId]);

  const loadMore = useCallback(async () => {
    try {
      const { images: more } = await listImages(datasetId, images.length);
      setImages((prev) => [...prev, ...more]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load more images.");
    }
  }, [datasetId, images.length]);

  useEffect(() => {
    // Deferred to a microtask — see hooks/useProjects.ts's comment on the
    // same pattern (react-hooks/set-state-in-effect).
    Promise.resolve().then(() => void refresh());
  }, [refresh]);

  const upload = useCallback(
    async (files: FileList | File[]) => {
      setUploading(true);
      setError(null);
      const uploaded: DatasetImage[] = [];
      const failures: string[] = [];
      for (const file of Array.from(files)) {
        try {
          uploaded.push(await uploadImage(datasetId, file));
        } catch (err) {
          failures.push(err instanceof Error ? err.message : `Failed to upload ${file.name}`);
        }
      }
      if (uploaded.length > 0) {
        setImages((prev) => [...uploaded, ...prev]);
        setTotal((prev) => prev + uploaded.length);
      }
      if (failures.length > 0) setError(failures.join("; "));
      setUploading(false);
    },
    [datasetId]
  );

  const remove = useCallback(async (imageId: string) => {
    await deleteImage(imageId);
    setImages((prev) => prev.filter((img) => img.id !== imageId));
    setTotal((prev) => Math.max(0, prev - 1));
  }, []);

  return { images, total, loading, uploading, error, refresh, loadMore, upload, remove };
}
