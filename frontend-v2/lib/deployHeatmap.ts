export interface DeployDay {
  date: Date;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export const WEEKDAY_LABELS = ["", "Mon", "", "Wed", "", "Fri", ""];
export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Colour step for a day's count: 0, 1, 2, 3-4 and 5+ deployments. */
export function levelFor(count: number): DeployDay["level"] {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  return count <= 4 ? 3 : 4;
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/**
 * Weeks (Sunday first) covering the last 12 months up to `today`, with the number of deployments created
 * on each local calendar day. Timestamps that do not parse, or lie in the future, are ignored.
 */
export function buildDeployWeeks(createdAt: string[], today: Date = new Date()): DeployDay[][] {
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const counts = new Map<string, number>();
  for (const iso of createdAt) {
    const t = new Date(iso);
    if (Number.isNaN(t.getTime())) continue;
    const key = dayKey(t);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const start = new Date(end);
  start.setDate(start.getDate() - 364);
  start.setDate(start.getDate() - start.getDay());

  const days: DeployDay[] = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    const count = counts.get(dayKey(cursor)) ?? 0;
    days.push({ date: new Date(cursor), count, level: levelFor(count) });
  }
  const weeks: DeployDay[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

export function totalDeploys(weeks: DeployDay[][]): number {
  return weeks.reduce((sum, week) => sum + week.reduce((s, d) => s + d.count, 0), 0);
}
