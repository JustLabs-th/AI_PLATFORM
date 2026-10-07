/**
 * Per-label object counts for the annotation page — pure, no browser imports.
 */

export interface LabelCountRow {
  /** Label id, or null for annotations without a label. */
  labelId: string | null;
  name: string;
  color?: string;
  count: number;
  imageCount: number;
}

interface LabelLike {
  id: string;
  name: string;
  color?: string;
}

interface AnnotationLike {
  label_id?: string | null;
  label_name?: string;
}

interface ServerCount {
  label_id: string | null;
  label_name: string;
  count: number;
  image_count: number;
}

/**
 * Every project label in palette order (zero counts included, so missing
 * classes are visible), then labels the server counted that the palette no
 * longer has, then "Unlabeled" when present.
 */
export function mergeLabelCounts(labels: readonly LabelLike[], counts: readonly ServerCount[]): LabelCountRow[] {
  const byId = new Map(counts.filter((c) => c.label_id).map((c) => [c.label_id as string, c]));
  const rows: LabelCountRow[] = labels.map((l) => ({
    labelId: l.id,
    name: l.name,
    color: l.color,
    count: byId.get(l.id)?.count ?? 0,
    imageCount: byId.get(l.id)?.image_count ?? 0,
  }));
  const known = new Set(labels.map((l) => l.id));
  for (const c of counts) {
    if (c.label_id && !known.has(c.label_id)) {
      rows.push({ labelId: c.label_id, name: c.label_name || "Unknown label", count: c.count, imageCount: c.image_count });
    }
  }
  const unlabeled = counts.filter((c) => !c.label_id);
  if (unlabeled.length > 0) {
    rows.push({
      labelId: null,
      name: "Unlabeled",
      count: unlabeled.reduce((sum, c) => sum + c.count, 0),
      imageCount: unlabeled.reduce((sum, c) => sum + c.image_count, 0),
    });
  }
  return rows;
}

/** Count one image's annotations per label, in the same row shape (imageCount is 1). */
export function countImageAnnotations(labels: readonly LabelLike[], annotations: readonly AnnotationLike[]): LabelCountRow[] {
  const counts = new Map<string | null, ServerCount>();
  for (const a of annotations) {
    const id = a.label_id || null;
    const entry = counts.get(id) ?? { label_id: id, label_name: a.label_name ?? "", count: 0, image_count: 1 };
    entry.count += 1;
    counts.set(id, entry);
  }
  return mergeLabelCounts(labels, [...counts.values()]).filter((r) => r.count > 0);
}
