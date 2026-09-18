"use client";

import Link from "next/link";
import { AlertTriangle, CheckCircle2, ImageOff, Rocket } from "lucide-react";
import type { DatasetImage } from "@/lib/imagesApi";
import { useBackgroundImages } from "@/hooks/useBackgroundImages";
import { projectSectionPath } from "@/lib/projectNavigation";

interface TrainModelCardProps {
  projectKey: string;
  datasetId: string;
  images: DatasetImage[];
  total: number;
  selectedImageId: string | null;
}

/**
 * Sits under the Annotations panel. Routes to the project's model-training
 * section, but first warns if any loaded image still has zero annotations —
 * with a per-image "skip (background)" and a bulk "skip all" that mark those
 * images background so a dataset that's all negative samples can still be
 * called ready. "Background" is client-side only (see useBackgroundImages).
 */
export function TrainModelCard({
  projectKey,
  datasetId,
  images,
  total,
  selectedImageId,
}: TrainModelCardProps) {
  const { bgIds, markBackground, unmarkBackground } = useBackgroundImages(datasetId);

  if (images.length === 0) return null;

  const pending = images.filter((i) => i.annotation_count === 0 && !bgIds.has(i.id));
  const selected = images.find((i) => i.id === selectedImageId) ?? null;
  const selectedIsPending =
    !!selected && selected.annotation_count === 0 && !bgIds.has(selected.id);
  const selectedIsBackground = !!selected && bgIds.has(selected.id);
  const allLoaded = images.length >= total;
  const trainHref = projectSectionPath(projectKey, "models");

  return (
    <div className="rounded-box border border-base-300 bg-base-100 p-3">
      <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
        <Rocket size={14} className="text-primary" /> Train a model
      </p>

      {pending.length > 0 ? (
        <div
          role="alert"
          className="alert alert-warning mb-3 flex items-start gap-1.5 py-2 text-xs"
        >
          <AlertTriangle size={13} className="mt-0.5 shrink-0" />
          <span>
            {pending.length} image{pending.length > 1 ? "s" : ""}{" "}
            {pending.length > 1 ? "have" : "has"} no annotation yet
            {allLoaded ? "" : ` (of ${images.length} loaded — load the rest to be sure)`}.
          </span>
        </div>
      ) : (
        <p className="mb-3 flex items-center gap-1.5 text-xs text-success">
          <CheckCircle2 size={13} className="shrink-0" />
          {allLoaded ? "All" : "All loaded"} images are annotated or marked background.
        </p>
      )}

      {selectedIsPending && (
        <button
          type="button"
          onClick={() => selected && markBackground(selected.id)}
          className="btn btn-outline btn-xs mb-2 w-full"
        >
          <ImageOff size={12} /> This image has no objects — skip
        </button>
      )}
      {selectedIsBackground && (
        <button
          type="button"
          onClick={() => selected && unmarkBackground(selected.id)}
          className="btn btn-ghost btn-xs mb-2 w-full text-base-content/60"
        >
          Marked as background — undo
        </button>
      )}
      {pending.length > 1 && (
        <button
          type="button"
          onClick={() => markBackground(pending.map((i) => i.id))}
          className="btn btn-ghost btn-xs mb-2 w-full text-base-content/60"
        >
          Skip all {pending.length} as background
        </button>
      )}

      <Link
        href={trainHref}
        className={`btn btn-sm mt-1 w-full ${pending.length > 0 ? "btn-outline" : "btn-primary"}`}
      >
        {pending.length > 0 ? "Go to training anyway" : "Go to training"}
      </Link>
    </div>
  );
}
