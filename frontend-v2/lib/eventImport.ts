/**
 * Pure helpers for "add Event snapshots to a dataset" (`POST …/datasets/{id}/images/from-events`).
 * Kept free of fetch/React so they can be unit-tested.
 */

/** ai-service accepts at most this many Events per request (`maxItems` on the endpoint). */
export const MAX_EVENTS_PER_IMPORT = 100;

export interface ImportedItem {
  event_id: string;
  image_id: string;
}

export interface SkippedItem {
  event_id: string;
  reason: string;
}

export interface EventImportResult {
  /** New dataset images. */
  imported: ImportedItem[];
  /** Imported by an earlier request: nothing was copied again. */
  existing: ImportedItem[];
  skipped: SkippedItem[];
}

const SKIP_REASON_LABEL: Record<string, string> = {
  invalid_event_id: "not a valid event id",
  event_not_found: "event not found in this project",
  no_snapshot: "no snapshot was captured for this event",
  copy_failed: "the snapshot could not be copied",
  save_failed: "the image could not be saved",
  lookup_failed: "the event could not be read",
};

export function skipReasonLabel(reason: string): string {
  return SKIP_REASON_LABEL[reason] ?? reason;
}

/** Split ids into request-sized groups, dropping empty and repeated ids. */
export function chunkEventIds(ids: readonly string[], size = MAX_EVENTS_PER_IMPORT): string[][] {
  const unique = Array.from(new Set(ids.filter((id) => id.length > 0)));
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += size) chunks.push(unique.slice(i, i + size));
  return chunks;
}

export function emptyImportResult(): EventImportResult {
  return { imported: [], existing: [], skipped: [] };
}

export function mergeImportResults(parts: readonly EventImportResult[]): EventImportResult {
  const merged = emptyImportResult();
  for (const part of parts) {
    merged.imported.push(...part.imported);
    merged.existing.push(...part.existing);
    merged.skipped.push(...part.skipped);
  }
  return merged;
}

/** One-line outcome, e.g. "3 added, 1 already in the dataset, 2 skipped". */
export function summarizeImport(result: EventImportResult): string {
  const parts: string[] = [];
  if (result.imported.length > 0) parts.push(`${result.imported.length} added`);
  if (result.existing.length > 0) parts.push(`${result.existing.length} already in the dataset`);
  if (result.skipped.length > 0) parts.push(`${result.skipped.length} skipped`);
  return parts.length > 0 ? parts.join(", ") : "Nothing was imported";
}

/** Skipped events grouped by reason, largest group first, for the result list. */
export function groupSkipped(result: EventImportResult): { reason: string; label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const item of result.skipped) counts.set(item.reason, (counts.get(item.reason) ?? 0) + 1);
  return Array.from(counts.entries())
    .map(([reason, count]) => ({ reason, label: skipReasonLabel(reason), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/**
 * Images worth pre-annotating: only the ones this request added. An image imported earlier may
 * already carry labels (or an earlier auto-label pass), and predicting again would duplicate them.
 */
export function imageIdsToPreAnnotate(result: EventImportResult): string[] {
  return result.imported.map((item) => item.image_id);
}

/**
 * One import is followed by at most one auto-label job, and ai-service accepts 500 image ids per job,
 * so the selection is capped at the same number.
 */
export const MAX_SELECTED_EVENTS = 500;

/** Select or deselect one event; selecting past the cap is ignored. Returns a new set. */
export function toggleSelected(
  selected: ReadonlySet<string>,
  id: string,
  max = MAX_SELECTED_EVENTS
): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else if (next.size < max) next.add(id);
  return next;
}

/** Header checkbox: deselect the page when all of it is selected, otherwise add what fits under the cap. */
export function togglePage(
  selected: ReadonlySet<string>,
  pageIds: readonly string[],
  max = MAX_SELECTED_EVENTS
): Set<string> {
  const next = new Set(selected);
  if (pageIds.length > 0 && pageIds.every((id) => next.has(id))) {
    for (const id of pageIds) next.delete(id);
    return next;
  }
  for (const id of pageIds) {
    if (next.size >= max) break;
    next.add(id);
  }
  return next;
}
