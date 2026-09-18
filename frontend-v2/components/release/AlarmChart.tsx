"use client";

import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { buildMockAlarms } from "@/lib/releaseMock";

const AXIS = { fontSize: 10, fill: "currentColor" } as const;
const TOOLTIP_STYLE = {
  borderRadius: 8,
  border: "1px solid var(--color-base-300)",
  backgroundColor: "var(--color-base-100)",
  fontSize: "0.8rem",
};

export function AlarmChart() {
  const data = useMemo(() => buildMockAlarms(99820260721), []);

  const totals = useMemo(
    () =>
      data.reduce(
        (acc, d) => {
          acc.critical += d.critical;
          acc.warning += d.warning;
          acc.info += d.info;
          acc.total += d.critical + d.warning + d.info;
          return acc;
        },
        { critical: 0, warning: 0, info: 0, total: 0 }
      ),
    [data]
  );

  return (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="mb-3 flex gap-2">
          <div className="flex-1 rounded-field bg-error/10 p-2 text-center">
            <p className="text-[0.65rem] font-bold text-error">CRITICAL</p>
            <p className="text-lg font-extrabold text-error">{totals.critical}</p>
          </div>
          <div className="flex-1 rounded-field bg-warning/10 p-2 text-center">
            <p className="text-[0.65rem] font-bold text-warning">WARNING</p>
            <p className="text-lg font-extrabold text-warning">{totals.warning}</p>
          </div>
          <div className="flex-1 rounded-field bg-info/10 p-2 text-center">
            <p className="text-[0.65rem] font-bold text-info">INFO</p>
            <p className="text-lg font-extrabold text-info">{totals.info}</p>
          </div>
        </div>

        <ResponsiveContainer width="100%" height={220}>
          <BarChart data={data} margin={{ top: 10, right: 10, left: -25, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" opacity={0.15} vertical={false} />
            <XAxis dataKey="month" tick={AXIS} tickLine={false} />
            <YAxis tick={AXIS} axisLine={false} tickLine={false} width={30} />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <Legend wrapperStyle={{ fontSize: "0.7rem", paddingTop: 8 }} iconType="circle" />
            <Bar dataKey="critical" name="Critical" stackId="a" fill="var(--color-error)" />
            <Bar dataKey="warning" name="Warning" stackId="a" fill="var(--color-warning)" />
            <Bar dataKey="info" name="Info" stackId="a" fill="var(--color-info)" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      <p className="mt-1 text-sm text-base-content/60">
        {totals.total.toLocaleString()} total trigger events in the last 12 months
      </p>
    </div>
  );
}
