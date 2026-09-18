"use client";

import { useCallback, useEffect, useState } from "react";
import {
  getAnnotations,
  saveAnnotations,
  type Annotation,
  type AnnotationDraft,
  type BBox,
} from "@/lib/imagesApi";

/**
 * Owns the annotation list for one selected image. Every mutation
 * (add/delete/relabel) immediately persists the *entire* current list via
 * `saveAnnotations` — that endpoint fully replaces an image's annotations
 * server-side (see lib/imagesApi.ts's doc comment), so there is no partial
 * "just save this one box" operation to expose; sending anything less than
 * the full list would silently delete the rest.
 */
export function useImageAnnotations(imageId: string | null) {
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  // Re-fetch the current image's annotations without changing imageId —
  // used after an auto-label pass writes new ones server-side.
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    let cancelled = false;

    // Deferred to a microtask so the reset/setState calls below run in a
    // callback rather than synchronously in the effect body
    // (react-hooks/set-state-in-effect) — same house pattern as
    // hooks/useProjects.ts's refresh() call.
    Promise.resolve().then(() => {
      if (cancelled) return;
      if (!imageId) {
        setAnnotations([]);
        return;
      }
      setLoading(true);
      setError(null);
      getAnnotations(imageId)
        .then((list) => {
          if (!cancelled) setAnnotations(list);
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load annotations.");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    });

    return () => {
      cancelled = true;
    };
  }, [imageId, reloadKey]);

  const persist = useCallback(
    async (next: AnnotationDraft[]) => {
      if (!imageId) return;
      setSaving(true);
      setError(null);
      try {
        await saveAnnotations(imageId, next);
        // Re-GET rather than trusting the POST echo: that response carries
        // no resolved `label_name`, and some deployments return an empty
        // body on a successful replace.
        setAnnotations(await getAnnotations(imageId));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save annotations.");
      } finally {
        setSaving(false);
      }
    },
    [imageId]
  );

  // Only bbox-shaped annotations round-trip through this editor — a
  // polygon annotation (a different, unbuilt shape this platform's domain
  // model also allows) has no `bbox` field; asserting one would silently
  // corrupt the payload, so such annotations are dropped rather than
  // resaved with a fabricated box. None are expected in practice (this
  // platform's annotations are all bbox so far), but "drop if unexpected
  // shape" is the safe failure, not "crash" or "send garbage".
  const toDraft = useCallback(
    (list: Annotation[]): AnnotationDraft[] =>
      list
        .filter((a): a is Annotation & { bbox: BBox } => a.bbox != null)
        .map((a) => ({ label_id: a.label_id ?? null, bbox: a.bbox })),
    []
  );

  const addBox = useCallback(
    (bbox: BBox, labelId: string | null) => {
      const next: AnnotationDraft[] = [...toDraft(annotations), { label_id: labelId, bbox }];
      return persist(next);
    },
    [annotations, persist, toDraft]
  );

  const removeBox = useCallback(
    (annotationId: string) => {
      const next = toDraft(annotations.filter((a) => a.id !== annotationId));
      return persist(next);
    },
    [annotations, persist, toDraft]
  );

  // Replace one box's geometry (label untouched) after a move/resize, then
  // persist the whole list — same full-replace contract as the others.
  const updateBox = useCallback(
    (annotationId: string, bbox: BBox) => {
      const next = annotations
        .filter((a): a is Annotation & { bbox: BBox } => a.bbox != null)
        .map((a) => ({
          label_id: a.label_id ?? null,
          bbox: a.id === annotationId ? bbox : a.bbox,
        }));
      return persist(next);
    },
    [annotations, persist]
  );

  return { annotations, loading, saving, error, addBox, removeBox, updateBox, reload };
}
