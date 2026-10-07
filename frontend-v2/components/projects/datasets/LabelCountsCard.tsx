"use client";

import { useMemo } from "react";
import type { Annotation, DatasetLabelStats } from "@/lib/imagesApi";
import type { Label } from "@/lib/labelsApi";
import { countImageAnnotations, mergeLabelCounts, type LabelCountRow } from "@/lib/labelCounts";

const DEFAULT_COLOR = "#6d28d9"; // --color-primary (tianyan), same fallback as AnnotationSidePanel

interface LabelCountsCardProps {
  labels: Label[];
  /** Annotations on the open image, or null when no image is open. */
  imageAnnotations: Annotation[] | null;
  stats: DatasetLabelStats | null;
  error: string | null;
}

function CountRows({ rows, showImages }: { rows: LabelCountRow[]; showImages: boolean }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map((r) => (
        <li key={r.labelId ?? "__unlabeled"} className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2 text-xs">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${r.labelId ? "" : "bg-base-content/30"}`}
              style={r.labelId ? { backgroundColor: r.color ?? DEFAULT_COLOR } : undefined}
            />
            <span className={`min-w-0 flex-1 truncate ${r.count === 0 ? "text-base-content/40" : ""}`}>
              {r.name}
            </span>
            <span className="font-mono tabular-nums font-semibold">{r.count}</span>
            {showImages && (
              <span
                className="w-14 text-right font-mono text-[0.65rem] tabular-nums text-base-content/45"
                title="Images containing this label"
              >
                {r.imageCount} img
              </span>
            )}
          </div>
          {showImages && (
            <progress className="progress progress-primary h-1" value={r.count} max={max} />
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * How many objects carry each label — on the open image and across the whole
 * dataset — so the author can see which classes still need examples.
 */
export function LabelCountsCard({ labels, imageAnnotations, stats, error }: LabelCountsCardProps) {
  const imageRows = useMemo(
    () => (imageAnnotations ? countImageAnnotations(labels, imageAnnotations) : []),
    [labels, imageAnnotations]
  );
  const datasetRows = useMemo(() => (stats ? mergeLabelCounts(labels, stats.labels) : []), [labels, stats]);

  return (
    <div className="rounded-box border border-base-300 bg-base-100">
      <p className="border-b border-base-300 px-3 py-2 text-sm font-semibold">Labeled objects</p>

      {imageAnnotations && (
        <div className="border-b border-base-300 px-3 py-2">
          <p className="mb-1.5 font-mono text-[0.65rem] tracking-wide text-base-content/45 uppercase">
            This image · {imageAnnotations.length}
          </p>
          {imageRows.length === 0 ? (
            <p className="text-xs text-base-content/40">No objects labeled yet.</p>
          ) : (
            <CountRows rows={imageRows} showImages={false} />
          )}
        </div>
      )}

      <div className="px-3 py-2">
        <p className="mb-1.5 font-mono text-[0.65rem] tracking-wide text-base-content/45 uppercase">
          Dataset
          {stats && ` · ${stats.total_objects} objects · ${stats.labeled_images}/${stats.total_images} images labeled`}
        </p>
        {error ? (
          <p role="alert" className="text-xs text-error">
            {error}
          </p>
        ) : !stats ? (
          <span className="loading loading-dots loading-xs text-primary" />
        ) : datasetRows.length === 0 ? (
          <p className="text-xs text-base-content/40">No labels defined yet.</p>
        ) : (
          <div className="max-h-64 overflow-y-auto pr-1">
            <CountRows rows={datasetRows} showImages />
          </div>
        )}
      </div>
    </div>
  );
}
