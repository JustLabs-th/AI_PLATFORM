"use client";

import { useMemo } from "react";
import { MONTH_NAMES, WEEKDAY_LABELS, buildDeployWeeks, totalDeploys } from "@/lib/deployHeatmap";

// Green scale on purpose, like GitHub's contribution graph, independent of the theme's brand palette.
const LEVEL_COLORS = ["var(--color-base-300)", "#0e4429", "#26a641", "#39d353", "#56e577"];
const CELL_SIZE = 11;
const CELL_GAP = 3;

function dateLabel(d: Date): string {
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** Deployments created per day over the last 12 months. `createdAt` are the deployments' creation times. */
export function DeployHeatmap({ createdAt }: { createdAt: string[] }) {
  const weeks = useMemo(() => buildDeployWeeks(createdAt), [createdAt]);
  const total = useMemo(() => totalDeploys(weeks), [weeks]);

  const monthLabels = useMemo(() => {
    let lastMonth = -1;
    return weeks.map((week) => {
      const first = week.find((d) => d.date.getDate() <= 7);
      if (first && first.date.getMonth() !== lastMonth) {
        lastMonth = first.date.getMonth();
        return MONTH_NAMES[lastMonth];
      }
      return "";
    });
  }, [weeks]);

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
                const tip = `${day.count > 0 ? day.count : "No"} deploy${day.count === 1 ? "" : "s"} on ${dateLabel(day.date)}`;
                return (
                  <div key={di} className="tooltip" data-tip={tip}>
                    <div
                      className="rounded-[2px] transition-transform hover:scale-125"
                      style={{ width: CELL_SIZE, height: CELL_SIZE, backgroundColor: LEVEL_COLORS[day.level] }}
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
          {total.toLocaleString()} deploy{total === 1 ? "" : "s"} in the last 12 months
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
