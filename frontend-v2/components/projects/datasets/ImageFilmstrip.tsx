"use client";

import { useImageBlobUrl } from "@/hooks/useImageBlobUrl";
import type { DatasetImage } from "@/lib/imagesApi";

interface ImageFilmstripProps {
  images: DatasetImage[];
  selectedId: string | null;
  onSelect: (imageId: string) => void;
  /** shown as a trailing button in the strip when more pages exist */
  canLoadMore: boolean;
  loadingMore: boolean;
  onLoadMore: () => void;
  loadedLabel: string;
}

/**
 * Horizontal, scrollable thumbnail strip that sits under the annotation
 * canvas — was a vertical grid in the left column, moved to the bottom so
 * the drawing area gets the full width (user request 2026-09-10).
 */
export function ImageFilmstrip({
  images,
  selectedId,
  onSelect,
  canLoadMore,
  loadingMore,
  onLoadMore,
  loadedLabel,
}: ImageFilmstripProps) {
  if (images.length === 0) {
    return (
      <p className="p-6 text-center text-sm text-base-content/40">
        No images yet — upload some to start annotating.
      </p>
    );
  }

  return (
    <div className="flex items-center gap-2 overflow-x-auto p-2">
      {images.map((image) => (
        <Thumbnail
          key={image.id}
          image={image}
          selected={image.id === selectedId}
          onSelect={() => onSelect(image.id)}
        />
      ))}

      {canLoadMore && (
        <button
          type="button"
          onClick={onLoadMore}
          disabled={loadingMore}
          className="btn btn-ghost h-24 w-24 shrink-0 flex-col gap-1 rounded-field border-2 border-dashed border-base-300 text-xs"
        >
          {loadingMore ? (
            <span className="loading loading-spinner loading-sm" />
          ) : (
            <>
              <span>Load more</span>
              <span className="font-mono text-[0.65rem] text-base-content/50">{loadedLabel}</span>
            </>
          )}
        </button>
      )}
    </div>
  );
}

function Thumbnail({
  image,
  selected,
  onSelect,
}: {
  image: DatasetImage;
  selected: boolean;
  onSelect: () => void;
}) {
  // Each thumbnail fetches the full image, not a resized one — this
  // platform has no dedicated thumbnail endpoint yet. Fine at dataset
  // sizes seen so far; revisit if a dataset with hundreds of large images
  // makes this page noticeably slow to open.
  const { url, loading } = useImageBlobUrl(image.id);

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`relative h-24 w-24 shrink-0 overflow-hidden rounded-field border-2 bg-base-200 ${
        selected ? "border-primary" : "border-transparent hover:border-base-300"
      }`}
    >
      {loading || !url ? (
        <span className="flex h-full items-center justify-center">
          <span className="loading loading-spinner loading-xs text-base-content/30" />
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- a blob: object URL, next/image can't optimize it
        <img src={url} alt="" className="h-full w-full object-cover" />
      )}
      {image.annotation_count > 0 && (
        <span className="badge badge-primary badge-xs absolute right-1 bottom-1 font-mono">
          {image.annotation_count}
        </span>
      )}
    </button>
  );
}
