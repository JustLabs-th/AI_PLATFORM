"use client";

import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  queryEventAnalytics,
  rangeDates,
  type AnalyticsPoint,
  type DashboardWidget,
} from "@/lib/dashboardsApi";

const COLORS = ["#6d28d9", "#f59e0b", "#34d399", "#a78bfa", "#f87171", "#60a5fa"];
const AXIS = { fontSize: 11, fill: "currentColor" } as const;

/** kpi / line / bar / pie — data from POST /v1/projects/{key}/events/analytics. */
export function AnalyticsWidget({
  projectKey,
  widget,
  timeRange,
}: {
  projectKey: string;
  widget: DashboardWidget;
  timeRange: string;
}) {
  const [points, setPoints] = useState<AnalyticsPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    // microtask-deferred so setState isn't synchronous in the effect body
    // (react-hooks/set-state-in-effect) — house pattern.
    Promise.resolve().then(() => {
      if (!active) return;
      setLoading(true);
      setError("");
      const { start, end } = rangeDates(timeRange);
      queryEventAnalytics(projectKey, {
        start,
        end,
        event_type: widget.event_type,
        schema_version: widget.schema_version,
        measure: widget.measure,
        measure_field: widget.measure_field,
        dimension: widget.dimension,
        time_bucket: widget.time_bucket,
        filters: widget.filters ?? [],
        limit: 100,
      })
        .then((p) => {
          if (active) setPoints(p);
        })
        .catch((cause: unknown) => {
          if (!active) return;
          // Surface it: a failed query used to render as a KPI of 0.
          setPoints([]);
          setError(cause instanceof Error ? cause.message : "Failed to query analytics");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    });
    return () => {
      active = false;
    };
  }, [projectKey, timeRange, widget]);

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center">
        <span className="loading loading-spinner loading-sm text-primary" />
      </div>
    );
  }

  if (error) {
    return (
      <p role="alert" className="py-6 text-center text-sm text-error">
        {error}
      </p>
    );
  }

  if (widget.type === "kpi") {
    return <p className="font-mono text-4xl font-extrabold tabular-nums">{(points[0]?.value ?? 0).toLocaleString()}</p>;
  }

  if (points.length === 0) {
    return <p className="py-10 text-center text-sm text-base-content/40">No Event data in this period.</p>;
  }

  if (widget.type === "pie") {
    return (
      <ResponsiveContainer width="100%" height={240}>
        <PieChart>
          <Pie data={points} dataKey="value" nameKey="key" outerRadius={86} label>
            {points.map((_, i) => (
              <Cell key={i} fill={COLORS[i % COLORS.length]} />
            ))}
          </Pie>
          <Tooltip />
        </PieChart>
      </ResponsiveContainer>
    );
  }

  if (widget.type === "line") {
    return (
      <ResponsiveContainer width="100%" height={240}>
        <LineChart data={points}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
          <XAxis dataKey="key" tick={AXIS} />
          <YAxis tick={AXIS} />
          <Tooltip />
          <Line type="monotone" dataKey="value" stroke={COLORS[0]} strokeWidth={2} dot={false} />
        </LineChart>
      </ResponsiveContainer>
    );
  }

  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={points}>
        <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
        <XAxis dataKey="key" tick={AXIS} />
        <YAxis tick={AXIS} />
        <Tooltip />
        <Bar dataKey="value" fill={COLORS[0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}
