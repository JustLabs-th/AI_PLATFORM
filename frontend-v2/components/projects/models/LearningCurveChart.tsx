"use client";

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useJobMetrics } from "@/hooks/useJobMetrics";
import type { CurvePoint } from "@/lib/metrics";

const AXIS = { fontSize: 10, fill: "currentColor" } as const;
const TOOLTIP_STYLE = {
  borderRadius: 8,
  border: "1px solid var(--color-base-300)",
  backgroundColor: "var(--color-base-100)",
  fontSize: "0.8rem",
} as const;

type Series = { key: keyof CurvePoint; name: string; color: string };

const QUALITY: Series[] = [
  { key: "mAP50", name: "mAP50", color: "var(--color-primary)" },
  { key: "mAP5095", name: "mAP50-95", color: "var(--color-secondary)" },
  { key: "precision", name: "Precision", color: "var(--color-info)" },
  { key: "recall", name: "Recall", color: "var(--color-success)" },
];
const LOSS: Series[] = [
  { key: "loss", name: "Train loss", color: "var(--color-error)" },
  { key: "val_loss", name: "Val box loss", color: "var(--color-accent)" },
];

function CurvePanel({
  title,
  points,
  series,
  isPercent,
}: {
  title: string;
  points: CurvePoint[];
  series: Series[];
  isPercent: boolean;
}) {
  const present = series.filter((s) => points.some((p) => p[s.key] !== undefined));
  if (present.length === 0) return null;
  const format = (v: unknown) =>
    typeof v === "number" ? (isPercent ? `${(v * 100).toFixed(1)}%` : v.toFixed(4)) : String(v);

  return (
    <div className="min-w-0 flex-1">
      <p className="mb-1 text-xs font-semibold text-base-content/70">{title}</p>
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={points} margin={{ top: 5, right: 10, left: -15, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" opacity={0.15} vertical={false} />
          <XAxis dataKey="epoch" tick={AXIS} tickLine={false} />
          <YAxis
            tick={AXIS}
            axisLine={false}
            tickLine={false}
            width={40}
            domain={isPercent ? [0, 1] : ["auto", "auto"]}
            tickFormatter={(v: number) => (isPercent ? `${Math.round(v * 100)}%` : String(v))}
          />
          <Tooltip
            formatter={(value, name) => [format(value), name]}
            labelFormatter={(epoch) => `Epoch ${epoch}`}
            contentStyle={TOOLTIP_STYLE}
          />
          <Legend wrapperStyle={{ fontSize: "0.7rem" }} />
          {present.map((s) => (
            <Line
              key={s.key}
              type="monotone"
              dataKey={s.key}
              name={s.name}
              stroke={s.color}
              strokeWidth={2}
              dot={points.length <= 30}
              isAnimationActive={false}
              connectNulls
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Per-epoch quality and loss curves for one training job. */
export function LearningCurveChart({ jobId, isLive }: { jobId: string; isLive: boolean }) {
  const { points, loading, error } = useJobMetrics(jobId, isLive);

  if (loading) {
    return (
      <div className="flex justify-center py-6">
        <span className="loading loading-spinner text-primary" />
      </div>
    );
  }
  if (error) {
    return (
      <div role="alert" className="alert alert-error text-xs">
        <span>{error}</span>
      </div>
    );
  }
  if (points.length === 0) {
    return (
      <p className="py-4 text-center text-xs text-base-content/50">
        {isLive ? "Waiting for the first epoch to finish…" : "No per-epoch metrics recorded for this run."}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-4 lg:flex-row">
      <CurvePanel title="Validation quality" points={points} series={QUALITY} isPercent />
      <CurvePanel title="Loss" points={points} series={LOSS} isPercent={false} />
    </div>
  );
}
