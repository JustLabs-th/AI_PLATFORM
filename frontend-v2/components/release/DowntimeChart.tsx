"use client";

import { useMemo } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { buildMockDowntime } from "@/lib/releaseMock";

const AXIS = { fontSize: 10, fill: "currentColor" } as const;

export function DowntimeChart() {
  const data = useMemo(() => buildMockDowntime(88420260721), []);
  const totalMinutes = useMemo(() => data.reduce((s, d) => s + d.minutes, 0), [data]);

  return (
    <div className="flex h-full flex-col justify-between">
      <ResponsiveContainer width="100%" height={270}>
        <AreaChart data={data} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
          <defs>
            <linearGradient id="downtimeGradient" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="var(--color-error)" stopOpacity={0.4} />
              <stop offset="95%" stopColor="var(--color-error)" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" opacity={0.15} vertical={false} />
          <XAxis dataKey="month" tick={AXIS} tickLine={false} />
          <YAxis
            tick={AXIS}
            axisLine={false}
            tickLine={false}
            width={30}
            label={{ value: "min", angle: -90, position: "insideLeft", fontSize: 10, fill: "currentColor" }}
          />
          <Tooltip
            formatter={(value) => [`${Number(value ?? 0)} min`, "Downtime"]}
            contentStyle={{
              borderRadius: 8,
              border: "1px solid var(--color-base-300)",
              backgroundColor: "var(--color-base-100)",
              fontSize: "0.8rem",
            }}
          />
          <Area
            type="monotone"
            dataKey="minutes"
            stroke="var(--color-error)"
            strokeWidth={2}
            fillOpacity={1}
            fill="url(#downtimeGradient)"
            dot={{ r: 3, fill: "var(--color-error)" }}
            activeDot={{ r: 5 }}
          />
        </AreaChart>
      </ResponsiveContainer>

      <p className="mt-1 text-sm text-base-content/60">
        {totalMinutes.toLocaleString()} min total downtime in the last 12 months
      </p>
    </div>
  );
}
