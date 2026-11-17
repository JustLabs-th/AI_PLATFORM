"use client";

import { createContext, useContext } from "react";
import type { EditorMode } from "@/lib/monitoringDiagram";

/**
 * The editor mode for canvas pieces that should not get it through their own
 * data (rewriting every edge object on a mode switch would re-render them all).
 */
export const MonitorModeContext = createContext<EditorMode>("edit");

export function useMonitorMode(): EditorMode {
  return useContext(MonitorModeContext);
}
