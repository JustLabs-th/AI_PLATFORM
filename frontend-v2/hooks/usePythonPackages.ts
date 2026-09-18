"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createPythonPackage,
  deletePythonPackage,
  getPackageSettings,
  listPythonPackages,
  updatePackageSettings,
  updatePythonPackage,
  type PackageInput,
  type PackageSettings,
  type PythonPackage,
} from "@/lib/pythonPackagesApi";

const DEFAULT_SETTINGS: PackageSettings = { max_packages_per_workflow: 20, allow_unlisted: false };

/** Owns the registry list, its search/show-disabled filter, and package + settings mutations. */
export function usePythonPackages() {
  const [packages, setPackages] = useState<PythonPackage[]>([]);
  const [settings, setSettings] = useState<PackageSettings>(DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [showDisabled, setShowDisabled] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [packageList, packageSettings] = await Promise.all([listPythonPackages(), getPackageSettings()]);
      setPackages(packageList || []);
      setSettings(packageSettings);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load package registry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(() => void load());
  }, [load]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return packages.filter(
      (item) =>
        (showDisabled || item.allowed) &&
        (!query ||
          item.name.toLowerCase().includes(query) ||
          item.display_name.toLowerCase().includes(query) ||
          item.description.toLowerCase().includes(query))
    );
  }, [packages, search, showDisabled]);

  const counts = useMemo(
    () => ({
      total: packages.length,
      allowed: packages.filter((item) => item.allowed).length,
      disabled: packages.filter((item) => !item.allowed).length,
    }),
    [packages]
  );

  const savePackage = useCallback(
    async (input: PackageInput & { name: string; editing: boolean }) => {
      setSaving(true);
      try {
        if (input.editing) {
          await updatePythonPackage(input.name, input);
        } else {
          await createPythonPackage({ ...input, name: input.name.toLowerCase() });
        }
        await load();
      } finally {
        setSaving(false);
      }
    },
    [load]
  );

  const toggleAllowed = useCallback(
    async (item: PythonPackage, allowed: boolean) => {
      setSaving(true);
      setError(null);
      try {
        const updated = await updatePythonPackage(item.name, {
          display_name: item.display_name,
          description: item.description,
          version_constraint: item.version_constraint || "",
          allowed,
        });
        setPackages((current) => current.map((entry) => (entry.name === item.name ? updated : entry)));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update package.");
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const removePackage = useCallback(
    async (name: string) => {
      setSaving(true);
      setError(null);
      try {
        await deletePythonPackage(name);
        setPackages((current) => current.filter((entry) => entry.name !== name));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to remove package.");
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const saveSettings = useCallback(async (input: PackageSettings) => {
    setSaving(true);
    try {
      const updated = await updatePackageSettings(input);
      setSettings(updated);
    } finally {
      setSaving(false);
    }
  }, []);

  return {
    packages: filtered,
    settings,
    counts,
    loading,
    saving,
    error,
    search,
    setSearch,
    showDisabled,
    setShowDisabled,
    refresh: load,
    savePackage,
    toggleAllowed,
    removePackage,
    saveSettings,
  };
}
