"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Per-dataset set of image IDs the user has marked as "background / no
 * objects" — a purely client-side convenience (localStorage), since
 * ai-service has no reviewed/negative-sample flag on an image. Used by the
 * dataset page to stop legitimately-empty background images from counting
 * as "not annotated yet" in the train-readiness check.
 *
 * Same `useSyncExternalStore` + raw-string-cached-snapshot pattern as
 * `useProjects.ts`'s liked-keys (a fresh Set each read would infinite-loop).
 */

const PREFIX = "tianyan:v2:bg-images:";
const EMPTY: Set<string> = new Set();

// Cache the parsed Set per storage key, invalidated when the raw string changes.
const cache = new Map<string, { raw: string | null; set: Set<string> }>();
const listeners = new Set<() => void>();

function read(key: string): Set<string> {
  let raw: string | null;
  try {
    raw = localStorage.getItem(key);
  } catch {
    raw = null;
  }
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.set;
  let set: Set<string>;
  try {
    set = new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    set = new Set();
  }
  cache.set(key, { raw, set });
  return set;
}

function write(key: string, set: Set<string>) {
  const raw = JSON.stringify([...set]);
  try {
    localStorage.setItem(key, raw);
  } catch {
    // best-effort — private mode / quota
  }
  cache.set(key, { raw, set });
  listeners.forEach((l) => l());
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useBackgroundImages(datasetId: string) {
  const key = PREFIX + datasetId;
  const getSnapshot = useCallback(() => read(key), [key]);
  const bgIds = useSyncExternalStore(subscribe, getSnapshot, () => EMPTY);

  const markBackground = useCallback(
    (ids: string | string[]) => {
      const next = new Set(read(key));
      (Array.isArray(ids) ? ids : [ids]).forEach((id) => next.add(id));
      write(key, next);
    },
    [key]
  );

  const unmarkBackground = useCallback(
    (id: string) => {
      const next = new Set(read(key));
      next.delete(id);
      write(key, next);
    },
    [key]
  );

  return { bgIds, markBackground, unmarkBackground };
}
