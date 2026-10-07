"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

const STORAGE_KEY = "workflowAutosave";
export const AUTOSAVE_DELAY_MS = 3000;

function readEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

// Off by default: Save on one node (saveNode) deliberately keeps other nodes'
// edits unsaved, and autosave would save them all.
function getServerSnapshot(): boolean {
  return false;
}

const listeners = new Set<() => void>();
function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  return () => listeners.delete(onStoreChange);
}

/**
 * Saves the whole draft `AUTOSAVE_DELAY_MS` after the last edit while enabled.
 * `draft` must change identity on every edit (it restarts the delay). A failed
 * save (e.g. a 409 conflict) is not retried for the same draft — only after
 * another edit — so a persistent error doesn't loop. The on/off choice is a
 * per-browser preference.
 */
export function useAutosave({
  draft,
  dirty,
  saving,
  save,
}: {
  draft: unknown;
  dirty: boolean;
  saving: boolean;
  save: () => Promise<boolean>;
}) {
  const enabled = useSyncExternalStore(subscribe, readEnabled, getServerSnapshot);
  const failedDraftRef = useRef<unknown>(null);

  useEffect(() => {
    if (!enabled || !dirty || saving || failedDraftRef.current === draft) return;
    const timer = setTimeout(() => {
      void save().then((ok) => {
        failedDraftRef.current = ok ? null : draft;
      });
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [enabled, dirty, saving, draft, save]);

  const toggle = useCallback(() => {
    try {
      localStorage.setItem(STORAGE_KEY, readEnabled() ? "0" : "1");
    } catch {
      // storage blocked — preference just won't persist
    }
    listeners.forEach((listener) => listener());
  }, []);

  return { enabled, toggle };
}
