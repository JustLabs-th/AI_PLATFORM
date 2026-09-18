"use client";

import { useCallback, useSyncExternalStore } from "react";

const STORAGE_KEY = "sidebarCollapsed";

function readCollapsed(): boolean {
  return localStorage.getItem(STORAGE_KEY) === "1";
}

// Starts expanded (matches frontend's ResponsiveDrawer default) — a fresh
// visitor sees full labels, not an icon rail they have to discover.
function getServerSnapshot(): boolean {
  return false;
}

const listeners = new Set<() => void>();
function notify() {
  listeners.forEach((listener) => listener());
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  return () => listeners.delete(onStoreChange);
}

/** Desktop sidebar icon-only/expanded toggle, persisted across visits. */
export function useSidebarCollapsed() {
  const collapsed = useSyncExternalStore(subscribe, readCollapsed, getServerSnapshot);

  const toggle = useCallback(() => {
    localStorage.setItem(STORAGE_KEY, readCollapsed() ? "0" : "1");
    notify();
  }, []);

  return { collapsed, toggle };
}
