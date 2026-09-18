// Mock data for the Release Management page — ported verbatim from
// frontend/app/index/release/page.tsx. IMPORTANT: this whole page is (and
// was, in the original) placeholder data seeded by a simple deterministic
// PRNG, not a real backend call — ai-service has no endpoint for
// alarm/downtime/deploy history yet. Kept as mock on the user's explicit
// direction ("เอามาไว้ก่อนก็ได้" — bring it over for now) rather than a
// backend-first rebuild; do not wire this to a real endpoint without
// re-checking the contract first, since none of these shapes come from one.

export interface DayCell {
  date: Date;
  count: number;
}

export function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

export function buildMockWeeks(seed: number): DayCell[][] {
  const rand = seededRandom(seed);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(start.getDate() - 370);
  start.setDate(start.getDate() - start.getDay());

  const days: DayCell[] = [];
  const cursor = new Date(start);
  while (cursor <= today) {
    const daysAgo = Math.round((today.getTime() - cursor.getTime()) / 86400000);
    const recentBoost = daysAgo < 35 ? 0.45 : 0;
    const r = rand();
    let count = 0;
    if (r + recentBoost > 0.82) count = 4;
    else if (r + recentBoost > 0.68) count = 3;
    else if (r + recentBoost > 0.5) count = 2;
    else if (r + recentBoost > 0.3) count = 1;
    days.push({ date: new Date(cursor), count });
    cursor.setDate(cursor.getDate() + 1);
  }

  const weeks: DayCell[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

export const WEEKDAY_LABELS = ["", "Mon", "", "Wed", "", "Fri", ""];
export const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface MonthlyDowntime {
  month: string;
  minutes: number;
}

export function buildMockDowntime(seed: number): MonthlyDowntime[] {
  const rand = seededRandom(seed);
  const today = new Date();
  const out: MonthlyDowntime[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    out.push({ month: MONTH_NAMES[d.getMonth()], minutes: Math.round(rand() * 180) });
  }
  return out;
}

export interface MonthlyAlarm {
  month: string;
  critical: number;
  warning: number;
  info: number;
}

export function buildMockAlarms(seed: number): MonthlyAlarm[] {
  const rand = seededRandom(seed);
  const today = new Date();
  const out: MonthlyAlarm[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
    out.push({
      month: MONTH_NAMES[d.getMonth()],
      critical: Math.round(rand() * 8),
      warning: Math.round(rand() * 25),
      info: Math.round(rand() * 60),
    });
  }
  return out;
}

export type Severity = "Critical" | "Warning" | "Info";

export interface AlarmDetailRecord {
  id: number;
  datetime: Date;
  line: string;
  station: string;
  aiModel: string;
  severity: Severity;
  detail: string;
  status: "Resolved" | "In Progress" | "Open";
}

const LINES = ["Line A", "Line B", "Line C", "Line D", "Line E"];
const STATIONS = [
  "Extruder Station",
  "Curing Press",
  "Tire Building Machine",
  "Bead Wrapping",
  "Green Tire Inspection",
  "Barcode Scan Point",
  "Weighing Station",
  "Final Visual Inspection",
];
const AI_MODELS = [
  "AI Tire Defect Detection",
  "AI Piece Counting",
  "AI Barcode Verification",
  "AI Machine Anomaly Detection",
  "AI Restricted Area Intrusion Detection",
  "AI Tire Dimension Inspection",
];
const DETAILS_BY_SEVERITY: Record<Severity, string[]> = {
  Critical: [
    "Consecutive tire defects exceeded the standard threshold",
    "AI camera lost connection to server",
    "Worker detected entering hazardous area without PPE",
    "Model accuracy dropped below minimum threshold",
  ],
  Warning: [
    "Model confidence score lower than usual",
    "Delay detected in image processing",
    "Piece count mismatch against MES data",
    "Insufficient lighting in detection area",
  ],
  Info: [
    "AI model version updated successfully",
    "Camera calibration completed on schedule",
    "System restarted per maintenance schedule",
    "Historical data logged for audit",
  ],
};

export function buildMockAlarmDetails(seed: number, count: number): AlarmDetailRecord[] {
  const rand = seededRandom(seed);
  const now = new Date();
  const records: AlarmDetailRecord[] = [];

  for (let i = 0; i < count; i++) {
    const daysAgo = Math.floor(rand() * 90);
    const dt = new Date(now);
    dt.setDate(dt.getDate() - daysAgo);
    dt.setHours(Math.floor(rand() * 24), Math.floor(rand() * 60), 0, 0);

    const sevRoll = rand();
    const severity: Severity = sevRoll > 0.85 ? "Critical" : sevRoll > 0.55 ? "Warning" : "Info";
    const detailPool = DETAILS_BY_SEVERITY[severity];

    records.push({
      id: i + 1,
      datetime: dt,
      line: LINES[Math.floor(rand() * LINES.length)],
      station: STATIONS[Math.floor(rand() * STATIONS.length)],
      aiModel: AI_MODELS[Math.floor(rand() * AI_MODELS.length)],
      severity,
      detail: detailPool[Math.floor(rand() * detailPool.length)],
      status: rand() > 0.6 ? "Resolved" : rand() > 0.3 ? "In Progress" : "Open",
    });
  }

  return records.sort((a, b) => b.datetime.getTime() - a.datetime.getTime());
}
