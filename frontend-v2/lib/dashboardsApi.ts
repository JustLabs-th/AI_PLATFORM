"use client";

import { aiFetch } from "@/lib/aiAuth";

export type WidgetType = "kpi" | "line" | "bar" | "pie" | "table" | "latest_evidence" | "live";
export type Measure = "count" | "sum" | "avg" | "min" | "max" | "distinct_count";

export type EvidenceKind = "snapshot" | "object_crop" | "video";

/** Built-in table columns; anything else is an Event payload path ("payload.text"). */
export const TABLE_BUILTIN_COLUMNS = { edge: "Edge", camera_key: "Camera" } as const;
export const DEFAULT_TABLE_COLUMNS = ["edge", "camera_key"];
export const DEFAULT_TABLE_ROWS = 10;

export function tableColumnLabel(column: string): string {
  return TABLE_BUILTIN_COLUMNS[column as keyof typeof TABLE_BUILTIN_COLUMNS] ?? column.replace(/^payload\./, "");
}

export interface WidgetFilter {
  field: string;
  operator: "eq" | "ne" | "contains";
  value: unknown;
}

export interface DashboardWidget {
  id: string;
  type: WidgetType;
  title: string;
  event_type?: string;
  schema_version?: number;
  measure: Measure;
  measure_field?: string;
  dimension?: string;
  time_bucket?: "hour" | "day" | "week" | "month";
  filters?: WidgetFilter[];
  /** table: columns after Time, in order (built-in keys or payload paths). */
  columns?: string[];
  /** table: evidence shown per row. */
  evidence?: EvidenceKind[];
  /** table: how many recent Events to list. */
  rows?: number;
  /** live: the camera to play, and whether to draw AI boxes. Plays only on the Edge display. */
  camera_key?: string;
  /**
   * live: instead of one camera, "the Nth camera of each Edge" (1-based). The backend turns it into that Edge's real
   * camera before the Edge pulls the dashboard; an Edge with fewer cameras leaves the widget out.
   */
  camera_slot?: number;
  live_mode?: "raw" | "ai";
  width: 3 | 4 | 6 | 8 | 12;
}

/** "Show on Edge": the Edge renders this dashboard from its own last 3 h of Events. */
export interface EdgeDisplaySettings {
  enabled: boolean;
  /** empty = every Edge of the project */
  edge_ids?: string[];
}

export interface DashboardDefinition {
  schema_version: 1;
  global_filters: { time_range: string };
  widgets: DashboardWidget[];
  edge_display?: EdgeDisplaySettings;
}

export interface ProjectDashboard {
  id: string;
  project_id: string;
  name: string;
  description: string;
  definition: DashboardDefinition;
  created_at: string;
  updated_at: string;
}

export interface AnalyticsPoint {
  key: string;
  value: number;
}

export const EMPTY_DEFINITION: DashboardDefinition = {
  schema_version: 1,
  global_filters: { time_range: "24h" },
  widgets: [],
};

export const TIME_RANGES = ["1h", "6h", "24h", "7d", "30d"] as const;

/** Absolute start/end for a relative range label. */
export function rangeDates(range: string): { start: string; end: string } {
  const end = new Date();
  const hours: Record<string, number> = { "1h": 1, "6h": 6, "24h": 24, "7d": 168, "30d": 720 };
  const start = new Date(end.getTime() - (hours[range] ?? 24) * 3_600_000);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function cloneDefinition(value?: DashboardDefinition): DashboardDefinition {
  return JSON.parse(JSON.stringify(value ?? EMPTY_DEFINITION)) as DashboardDefinition;
}

async function req<T>(
  path: string,
  init?: { method?: string; body?: unknown },
  fallback = "Request failed"
): Promise<T> {
  const res = await aiFetch(path, init);
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { detail: text };
  }
  if (!res.ok) {
    const d = body as { detail?: string; title?: string };
    throw new Error(d?.detail || d?.title || fallback);
  }
  return (body as { data?: T })?.data as T;
}

const base = (k: string) => `/projects/${encodeURIComponent(k)}/dashboards`;

export const listDashboards = (k: string) =>
  req<ProjectDashboard[]>(base(k), undefined, "Failed to load dashboards").then((r) => r ?? []);

export const createDashboard = (
  k: string,
  body: { name: string; description: string; definition: DashboardDefinition }
) => req<ProjectDashboard>(base(k), { method: "POST", body }, "Failed to create dashboard");

export const updateDashboard = (
  k: string,
  id: string,
  body: { name: string; description: string; definition: DashboardDefinition }
) =>
  req<ProjectDashboard>(
    `${base(k)}/${encodeURIComponent(id)}`,
    { method: "PUT", body },
    "Failed to save dashboard"
  );

export const deleteDashboard = (k: string, id: string) =>
  req<void>(`${base(k)}/${encodeURIComponent(id)}`, { method: "DELETE" }, "Failed to delete dashboard");

export interface AnalyticsQuery {
  event_type?: string;
  schema_version?: number;
  measure: Measure;
  measure_field?: string;
  dimension?: string;
  time_bucket?: string;
  filters?: WidgetFilter[];
  start: string;
  end: string;
  limit?: number;
}

export async function queryEventAnalytics(
  projectKey: string,
  query: AnalyticsQuery
): Promise<AnalyticsPoint[]> {
  const data = await req<{ points?: AnalyticsPoint[] }>(
    `/projects/${encodeURIComponent(projectKey)}/events/analytics`,
    { method: "POST", body: query },
    "Failed to query analytics"
  );
  return data?.points ?? [];
}
