/**
 * Pure helpers for training metrics — no browser or network imports, so the
 * Node test runner can exercise them directly.
 */

/**
 * `metrics` may arrive as an object, a JSON string, or a base64-encoded JSON
 * string — best-effort decode, `null` if none of those work.
 */
export function decodeMetrics(raw?: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw !== "string") return null;
  const candidates = [raw];
  try {
    candidates.push(atob(raw));
  } catch {
    // not base64
  }
  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try next
    }
  }
  return null;
}

export function formatMetricValue(v: unknown): string {
  if (typeof v === "number") return v <= 1 ? `${(v * 100).toFixed(1)}%` : v.toFixed(2);
  return String(v);
}

/** Keys ai-worker's `train_yolo.on_train_epoch_end` reports per epoch. */
export const QUALITY_KEYS = ["mAP50", "mAP5095", "precision", "recall"] as const;
export const LOSS_KEYS = ["loss", "val_loss"] as const;

type CurveKey = (typeof QUALITY_KEYS)[number] | (typeof LOSS_KEYS)[number];

export type CurvePoint = { epoch: number } & Partial<Record<CurveKey, number>>;

function finite(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

/**
 * Turn `GET /v1/jobs/{id}/metrics` rows into chart points: one per epoch,
 * ascending. The epoch comes from the row, falling back to the snapshot's own
 * `epoch` field; rows with neither, or with no plottable value, are dropped.
 * A repeated epoch (worker retry) keeps the last row seen.
 */
export function toLearningCurve(
  entries: ReadonlyArray<{ epoch?: unknown; metrics?: unknown }>
): CurvePoint[] {
  const byEpoch = new Map<number, CurvePoint>();
  for (const entry of entries) {
    const metrics = decodeMetrics(entry.metrics);
    if (!metrics) continue;
    const epoch = finite(entry.epoch) ?? finite(metrics.epoch);
    if (epoch === undefined || epoch < 0) continue;
    const point: CurvePoint = { epoch };
    let hasValue = false;
    for (const key of [...QUALITY_KEYS, ...LOSS_KEYS]) {
      const value = finite(metrics[key]);
      if (value !== undefined) {
        point[key] = value;
        hasValue = true;
      }
    }
    if (hasValue) byEpoch.set(epoch, point);
  }
  return [...byEpoch.values()].sort((a, b) => a.epoch - b.epoch);
}
