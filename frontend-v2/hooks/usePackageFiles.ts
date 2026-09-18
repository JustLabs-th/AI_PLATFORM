"use client";

import { useCallback, useEffect, useState } from "react";
import {
  deletePackageFile,
  fetchPackageFromPyPI,
  listPackageFiles,
  uploadPackageFile,
  type PythonPackageFile,
} from "@/lib/pythonPackagesApi";

/** Owns the uploaded-wheel-file list for one package, scoped to whichever package the files dialog has open. */
export function usePackageFiles(packageName: string | null) {
  const [files, setFiles] = useState<PythonPackageFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!packageName) {
      Promise.resolve().then(() => setFiles([]));
      return;
    }
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      setLoading(true);
      listPackageFiles(packageName)
        .then((list) => {
          if (!cancelled) setFiles(list || []);
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load package files.");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    });
    return () => {
      cancelled = true;
    };
  }, [packageName]);

  const upload = useCallback(
    async (file: File) => {
      if (!packageName) return;
      setBusy(true);
      setError(null);
      try {
        const uploaded = await uploadPackageFile(packageName, file);
        setFiles((current) => [...current, uploaded]);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to upload package file.");
      } finally {
        setBusy(false);
      }
    },
    [packageName]
  );

  const fetchFromPyPI = useCallback(
    async (version: string) => {
      if (!packageName) return;
      setBusy(true);
      setError(null);
      try {
        const fetched = await fetchPackageFromPyPI(packageName, version);
        setFiles((current) => [...current, ...(fetched || [])]);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to fetch package from PyPI.");
      } finally {
        setBusy(false);
      }
    },
    [packageName]
  );

  const remove = useCallback(
    async (fileId: string) => {
      if (!packageName) return;
      setBusy(true);
      setError(null);
      try {
        await deletePackageFile(packageName, fileId);
        setFiles((current) => current.filter((entry) => entry.id !== fileId));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to remove package file.");
      } finally {
        setBusy(false);
      }
    },
    [packageName]
  );

  return { files, loading, busy, error, upload, fetchFromPyPI, remove };
}
