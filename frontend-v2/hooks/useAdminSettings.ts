"use client";

import { useCallback, useEffect, useState } from "react";
import { adminSettingsApi, type ConnectionResult, type PlatformSetting } from "@/lib/adminSettingsApi";

/** Loads the platform settings and wraps each change so the page only deals with outcomes. */
export function useAdminSettings() {
  const [settings, setSettings] = useState<PlatformSetting[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyKey, setBusyKey] = useState("");
  const [testing, setTesting] = useState(false);
  const [connection, setConnection] = useState<ConnectionResult | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const list = await adminSettingsApi.list(signal);
      if (signal?.aborted) return;
      setSettings(list);
      setError("");
    } catch (err) {
      if (!signal?.aborted) setError(err instanceof Error ? err.message : "Could not load settings");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    return () => controller.abort();
  }, [refresh]);

  const change = useCallback(async (key: string, operation: () => Promise<PlatformSetting>) => {
    setBusyKey(key);
    setError("");
    try {
      const updated = await operation();
      setSettings((current) => current.map((item) => (item.key === updated.key ? updated : item)));
      // The saved value may change what the server accepts, so an earlier test result no longer applies.
      setConnection(null);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the setting");
      return false;
    } finally {
      setBusyKey("");
    }
  }, []);

  const save = useCallback((key: string, value: string) => change(key, () => adminSettingsApi.set(key, value)), [change]);
  const reset = useCallback((key: string) => change(key, () => adminSettingsApi.clear(key)), [change]);

  const testConnection = useCallback(async () => {
    setTesting(true);
    setConnection(null);
    try {
      setConnection(await adminSettingsApi.testLogicGenerator());
    } catch (err) {
      setConnection({ ok: false, message: err instanceof Error ? err.message : "The test could not run" });
    } finally {
      setTesting(false);
    }
  }, []);

  return { settings, loading, error, busyKey, testing, connection, save, reset, testConnection };
}
