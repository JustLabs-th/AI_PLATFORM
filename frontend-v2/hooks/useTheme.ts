"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";

export type ThemeMode = "light" | "dark";

const STORAGE_KEY = "theme";
const THEME_ATTR: Record<ThemeMode, string> = {
  light: "tianyan",
  dark: "tianyan-dark",
};

function readMode(): ThemeMode {
  const stored = localStorage.getItem(STORAGE_KEY) as ThemeMode | null;
  if (stored) return stored;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// Matches root layout's hardcoded data-theme="tianyan" — useSyncExternalStore
// renders this on the server and on the client's first hydration pass, then
// immediately re-renders with the real client value. That's what makes this
// hydration-safe without a manual "mounted" flag or an effect that calls
// setState directly (the pattern react-hooks/set-state-in-effect flags).
function getServerSnapshot(): ThemeMode {
  return "light";
}

const listeners = new Set<() => void>();
function notify() {
  listeners.forEach((listener) => listener());
}

function subscribe(onStoreChange: () => void) {
  listeners.add(onStoreChange);
  // Cross-tab: another tab toggling the theme updates this one too.
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) onStoreChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onStoreChange);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Owns the light/dark toggle between the "tianyan" (default) and
 * "tianyan-dark" daisyUI themes. `mode` is read via useSyncExternalStore
 * (the React-sanctioned way to read a browser-only source like
 * localStorage/matchMedia without a hydration mismatch); applying it to
 * `data-theme` on <html> is a genuine effect (synchronizing an external
 * system, not setting React state), which is what effects are for.
 */
export function useTheme() {
  const mode = useSyncExternalStore(subscribe, readMode, getServerSnapshot);

  useEffect(() => {
    document.documentElement.dataset.theme = THEME_ATTR[mode];
  }, [mode]);

  const toggle = useCallback(() => {
    const next: ThemeMode = readMode() === "dark" ? "light" : "dark";
    localStorage.setItem(STORAGE_KEY, next);
    notify();
  }, []);

  return { mode, toggle };
}
