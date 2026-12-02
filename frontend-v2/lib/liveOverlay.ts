import type { LiveOverlayMetadata } from "@/lib/cameraCaptureApi";

/**
 * Parses one overlay message from the Edge's "overlay" WebRTC data channel.
 * The payload is untrusted: anything that is not an object with an `objects`
 * array is dropped, and missing lists default to empty.
 */
export function parseOverlayMessage(data: unknown): LiveOverlayMetadata | null {
  if (typeof data !== "string" || data.length > 256 * 1024) return null;
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.objects)) return null;
  return {
    frame_num: typeof record.frame_num === "number" ? record.frame_num : 0,
    objects: record.objects as LiveOverlayMetadata["objects"],
    zones: Array.isArray(record.zones) ? (record.zones as LiveOverlayMetadata["zones"]) : [],
    people: record.people,
  };
}

/** Whether an overlay message has nothing to draw (no objects and no people). */
export function overlayIsEmpty(metadata: LiveOverlayMetadata | null | undefined): boolean {
  if (!metadata) return true;
  const people = Array.isArray(metadata.people) ? metadata.people.length : 0;
  return metadata.objects.length === 0 && people === 0;
}

/**
 * With "run inference every N frames" the frames in between carry no detections, so the Edge
 * sends overlays with empty lists between real results. Showing them would make boxes and
 * skeletons blink at the inference rate. An empty overlay that arrives shortly after a
 * non-empty one is therefore held back; after `holdMs` of nothing the picture clears for real.
 */
export function shouldHoldOverlay(
  next: LiveOverlayMetadata | null | undefined,
  msSinceNonEmpty: number,
  holdMs: number = 600,
): boolean {
  return overlayIsEmpty(next) && msSinceNonEmpty < holdMs;
}
