/** Small pure helpers for the zone editor (one frame, many zones). Points are normalized 0-1. */

export interface ZoneLike {
  id: string;
  name: string;
  polygon?: number[][];
}

/** The mean of a polygon's points: where its label sits. null for a polygon with no points. */
export function centroid(polygon: number[][] | undefined): [number, number] | null {
  if (!polygon || polygon.length === 0) return null;
  const sum = polygon.reduce((acc, [x, y]) => [acc[0] + x, acc[1] + y], [0, 0]);
  return [sum[0] / polygon.length, sum[1] / polygon.length];
}

/** A zone needs at least three points to enclose anything; the Edge refuses fewer. */
export const MIN_ZONE_POINTS = 3;

export function zonePointCount(zone: ZoneLike): number {
  return Array.isArray(zone.polygon) ? zone.polygon.length : 0;
}

export function incompleteZones<Z extends ZoneLike>(zones: Z[]): Z[] {
  return zones.filter((zone) => zonePointCount(zone) < MIN_ZONE_POINTS);
}

/**
 * Which zone is being drawn: the remembered one while it still exists, else the last zone (a zone just added is
 * the last), else none. Keeps the choice stable when zones are removed or reordered.
 */
export function activeZoneIndex(zones: ZoneLike[], activeId: string | null): number {
  if (zones.length === 0) return -1;
  const found = zones.findIndex((zone) => zone.id === activeId);
  return found >= 0 ? found : zones.length - 1;
}
