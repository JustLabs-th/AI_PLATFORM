"use client";

import { useEffect, useState } from "react";
import { queryEventAnalytics, rangeDates, type AnalyticsPoint } from "@/lib/dashboardsApi";
import { listDeployments } from "@/lib/deploymentsApi";
import { listEvents, type WorkflowEvent } from "@/lib/eventsApi";

export const ACTIVITY_RANGES = ["24h", "7d", "30d"] as const;
export type ActivityRange = (typeof ACTIVITY_RANGES)[number];

/** Hourly buckets for a day, daily buckets beyond that. */
export function bucketFor(range: ActivityRange): "hour" | "day" {
  return range === "24h" ? "hour" : "day";
}

const RECENT_LIMIT = 50;

interface Activity {
  over_time: AnalyticsPoint[];
  by_type: AnalyticsPoint[];
  recent: WorkflowEvent[];
  total: number;
  deploy_dates: string[];
}

const EMPTY: Activity = { over_time: [], by_type: [], recent: [], total: 0, deploy_dates: [] };

/**
 * Real Event activity for the project Overview: counts over time, counts per Event type, and the latest
 * Events. Everything comes from the existing Event endpoints; nothing is generated client-side.
 */
export function useProjectActivity(projectKey: string, range: ActivityRange) {
  const [data, setData] = useState<Activity>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const { start, end } = rangeDates(range);
    Promise.resolve()
      .then(() => {
        if (cancelled) return null;
        setLoading(true);
        setError(null);
        return Promise.all([
          queryEventAnalytics(projectKey, { measure: "count", time_bucket: bucketFor(range), start, end, limit: 200 }),
          queryEventAnalytics(projectKey, { measure: "count", dimension: "event_type", start, end, limit: 20 }),
          listEvents(projectKey, { limit: RECENT_LIMIT, offset: 0 }),
          listDeployments(projectKey),
        ]);
      })
      .then((result) => {
        if (!result || cancelled) return;
        const [over_time, by_type, page, deployments] = result;
        setData({ over_time, by_type, recent: page.events, total: page.total, deploy_dates: deployments.map((d) => d.created_at) });
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load project activity.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectKey, range]);

  return { ...data, loading, error };
}
