"use client";

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AnalyticsPoint } from "@/lib/dashboardsApi";
import type { ActivityRange } from "@/hooks/useProjectActivity";

const AXIS = { fontSize: 10, fill: "currentColor" } as const;
const TOOLTIP_STYLE = {
  borderRadius: 8,
  border: "1px solid var(--color-base-300)",
  backgroundColor: "var(--color-base-100)",
  fontSize: "0.8rem",
};

function label(key: string, range: ActivityRange): string {
  const d = new Date(key);
  if (Number.isNaN(d.getTime())) return key;
  return range === "24h"
    ? d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

interface EventActivityChartProps {
  points: AnalyticsPoint[];
  range: ActivityRange;
}

export function EventActivityChart({ points, range }: EventActivityChartProps) {
  const data = useMemo(() => points.map((p) => ({ name: label(p.key, range), count: p.value })), [points, range]);

  if (data.length === 0) {
    return <p className="py-10 text-center text-sm text-base-content/50">No Events in this period.</p>;
  }
  return (
    <div className="h-56 w-full text-base-content/60">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-base-300)" vertical={false} />
          <XAxis dataKey="name" tick={AXIS} interval="preserveStartEnd" />
          <YAxis tick={AXIS} allowDecimals={false} />
          <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: "var(--color-base-200)" }} />
          <Bar dataKey="count" name="Events" fill="var(--color-primary)" radius={[3, 3, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
