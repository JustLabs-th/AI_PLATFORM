"use client";

import { useMemo } from "react";
import { MONTH_NAMES, WEEKDAY_LABELS, buildMockWeeks } from "@/lib/releaseMock";

interface DeployHeatmapProps {
  seed: number;
  unitLabel: string;
}

// Green scale (independent of the theme's brand palette on purpose — this
// mirrors GitHub's own contribution graph convention, which readers already
// recognize regardless of light/dark mode).
const LEVEL_COLORS = ["var(--color-base-300)", "#0e4429", "#26a641", "#39d353", "#56e577"];

const CELL_SIZE = 11;
const CELL_GAP = 3;

export function DeployHeatmap({ seed, unitLabel }: DeployHeatmapProps) {
  const weeks = useMemo(() => buildMockWeeks(seed), [seed]);
  const totalChecks = useMemo(
    () => weeks.reduce((sum, w) => sum + w.reduce((s, d) => s + d.count * 7 + (d.count > 0 ? 3 : 0), 0), 0),
    [weeks]
  );

  const monthLabels = useMemo(
    () =>
      weeks.reduce<{ labels: string[]; lastMonth: number }>(
        (acc, week) => {
          const firstOfMonth = week.find((d) => d.date.getDate() <= 7);
          if (firstOfMonth && firstOfMonth.date.getMonth() !== acc.lastMonth) {
            return {
              labels: [...acc.labels, MONTH_NAMES[firstOfMonth.date.getMonth()]],
              lastMonth: firstOfMonth.date.getMonth(),
            };
          }
          return { labels: [...acc.labels, ""], lastMonth: acc.lastMonth };
        },
        { labels: [], lastMonth: -1 }
      ).labels,
    [weeks]
  );

  return (
    <div>
      <div className="overflow-x-auto pb-1">
        <div className="inline-flex" style={{ gap: CELL_GAP }}>
          <div className="mr-1 flex flex-col" style={{ gap: CELL_GAP, marginTop: CELL_SIZE + CELL_GAP + 4 }}>
            {WEEKDAY_LABELS.map((label, i) => (
              <span
                key={i}
                className="text-[0.65rem] text-base-content/50"
                style={{ height: CELL_SIZE, lineHeight: `${CELL_SIZE}px` }}
              >
                {label}
              </span>
            ))}
          </div>

          {weeks.map((week, wi) => (
            <div key={wi} className="flex flex-col" style={{ gap: CELL_GAP }}>
              <span className="h-4 whitespace-nowrap text-[0.68rem] text-base-content/50">{monthLabels[wi]}</span>
              {Array.from({ length: 7 }).map((_, di) => {
                const day = week[di];
                if (!day) return <div key={di} style={{ width: CELL_SIZE, height: CELL_SIZE }} />;
                const label =
                  day.count > 0
                    ? `${day.count * 7 + 3} ${unitLabel} on ${day.date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
                    : `No ${unitLabel} on ${day.date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
                return (
                  <div key={di} className="tooltip" data-tip={label}>
                    <div
                      className="rounded-[2px] transition-transform hover:scale-125"
                      style={{ width: CELL_SIZE, height: CELL_SIZE, backgroundColor: LEVEL_COLORS[day.count] }}
                    />
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
        <p className="text-sm text-base-content/60">
          {totalChecks.toLocaleString()} {unitLabel} in the last 12 months
        </p>
        <div className="flex items-center gap-1">
          <span className="text-xs text-base-content/50">Less</span>
          {LEVEL_COLORS.map((color, i) => (
            <div key={i} className="rounded-[2px]" style={{ width: CELL_SIZE, height: CELL_SIZE, backgroundColor: color }} />
          ))}
          <span className="text-xs text-base-content/50">More</span>
        </div>
      </div>
    </div>
  );
}
