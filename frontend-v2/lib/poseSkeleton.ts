// Drawing helpers for the live view's pose overlay. Keypoints are normalized
// [0,1] [x, y, confidence] triplets from the Edge, in COCO-17 order.

export type PoseKeypoint = [number, number, number];

export interface PoseOverlayPerson {
  confidence: number;
  bbox: [number, number, number, number]; // normalized x, y, w, h
  /** True when the person's feet (bottom-centre of the box) are inside a camera zone. */
  in_zone: boolean;
  keypoints: PoseKeypoint[];
}

// COCO-17 bones as pairs of keypoint indices: face, arms, torso, legs.
export const COCO17_BONES: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [0, 2], [1, 3], [2, 4],
  [5, 6], [5, 7], [7, 9], [6, 8], [8, 10],
  [5, 11], [6, 12], [11, 12],
  [11, 13], [13, 15], [12, 14], [14, 16],
];

export const MIN_KEYPOINT_CONFIDENCE = 0.3;

export interface PoseSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

function visible(point: PoseKeypoint | undefined, minConfidence: number): point is PoseKeypoint {
  return Boolean(
    point &&
      Number.isFinite(point[0]) &&
      Number.isFinite(point[1]) &&
      point[2] >= minConfidence,
  );
}

/** Bones whose two ends are both confident enough to draw. */
export function visibleBones(
  keypoints: PoseKeypoint[],
  minConfidence: number = MIN_KEYPOINT_CONFIDENCE,
): PoseSegment[] {
  const segments: PoseSegment[] = [];
  for (const [a, b] of COCO17_BONES) {
    const from = keypoints[a];
    const to = keypoints[b];
    if (visible(from, minConfidence) && visible(to, minConfidence)) {
      segments.push({ x1: from[0], y1: from[1], x2: to[0], y2: to[1] });
    }
  }
  return segments;
}

/** Keypoints confident enough to draw as joints. */
export function visibleJoints(
  keypoints: PoseKeypoint[],
  minConfidence: number = MIN_KEYPOINT_CONFIDENCE,
): PoseKeypoint[] {
  return keypoints.filter((point) => visible(point, minConfidence));
}

/** Untrusted overlay JSON in, only well-formed people out. */
export function parsePoseOverlayPeople(value: unknown): PoseOverlayPerson[] {
  if (!Array.isArray(value)) return [];
  const people: PoseOverlayPerson[] = [];
  for (const item of value.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const bbox = record.bbox;
    const keypoints = record.keypoints;
    if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every((n) => typeof n === "number")) continue;
    if (!Array.isArray(keypoints)) continue;
    const points: PoseKeypoint[] = [];
    for (const raw of keypoints.slice(0, 64)) {
      if (Array.isArray(raw) && raw.length >= 3 && raw.slice(0, 3).every((n) => typeof n === "number")) {
        points.push([raw[0], raw[1], raw[2]]);
      } else {
        points.push([Number.NaN, Number.NaN, 0]); // keep the index so bones stay aligned
      }
    }
    people.push({
      confidence: typeof record.confidence === "number" ? record.confidence : 0,
      bbox: [bbox[0], bbox[1], bbox[2], bbox[3]],
      in_zone: record.in_zone === true,
      keypoints: points,
    });
  }
  return people;
}
