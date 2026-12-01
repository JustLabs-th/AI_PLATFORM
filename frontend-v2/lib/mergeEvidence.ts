import type { EventEvidence } from "./eventsApi";

/** Poll gives up after this long: evidence that is not ready by then will not appear on its own. */
export const EVIDENCE_POLL_MAX_MS = 2 * 60 * 1000;

/**
 * Merge a freshly polled evidence list into the one on screen. Every poll returns a new
 * presigned URL for the same object; swapping `src` makes the browser re-download the file and
 * the image flickers or disappears. An item that is already ready and unchanged keeps its
 * previous object (and so its URL) until that URL is near expiry (the caller re-lists on open).
 */
export function mergeEvidence(prev: EventEvidence[] | null, next: EventEvidence[]): EventEvidence[] {
  if (!prev) return next;
  const old = new Map(prev.map((item) => [item.id, item]));
  return next.map((item) => {
    const before = old.get(item.id);
    if (before && before.status === "ready" && item.status === "ready" && before.url) return before;
    return item;
  });
}

/** True while polling is still worthwhile: no video yet and the time budget is not spent. */
export function shouldPollEvidence(items: EventEvidence[] | null, elapsedMs: number): boolean {
  if (elapsedMs >= EVIDENCE_POLL_MAX_MS) return false;
  return !(items ?? []).some((item) => item.kind === "video" && item.status === "ready");
}
