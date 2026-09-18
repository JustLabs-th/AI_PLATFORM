"use client";

import Link from "next/link";
import { ImageIcon, Trash2 } from "lucide-react";
import type { Dataset } from "@/lib/datasetsApi";

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return iso;
  }
}

interface DatasetListProps {
  datasets: Dataset[];
  projectKey: string;
  onDelete: (dataset: Dataset) => void;
}

export function DatasetList({ datasets, projectKey, onDelete }: DatasetListProps) {
  if (datasets.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 rounded-box border border-dashed border-base-300 p-10 text-center text-base-content/50">
        <ImageIcon size={28} className="text-base-content/30" />
        <p className="text-sm">No datasets yet — create one to start uploading images.</p>
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-2">
      {datasets.map((dataset) => (
        <li
          key={dataset.id}
          className="flex items-center gap-4 rounded-box border border-base-300 bg-base-100 px-4 py-3 transition-colors hover:border-primary/40"
        >
          <Link
            href={`/projects/${projectKey}/datasets/${dataset.id}`}
            className="min-w-0 flex-1"
          >
            <p className="truncate text-sm font-medium">{dataset.name}</p>
            {dataset.description && (
              <p className="truncate text-xs text-base-content/50">{dataset.description}</p>
            )}
          </Link>

          <span className="flex shrink-0 items-center gap-1.5 font-mono text-xs text-base-content/50">
            <ImageIcon size={13} />
            {dataset.image_count} {dataset.image_count === 1 ? "image" : "images"}
          </span>

          <span className="hidden shrink-0 text-xs text-base-content/40 sm:inline">
            {formatDate(dataset.created_at)}
          </span>

          <button
            type="button"
            onClick={() => onDelete(dataset)}
            aria-label={`Delete ${dataset.name}`}
            className="btn btn-ghost btn-square btn-xs shrink-0 text-base-content/40 hover:text-error"
          >
            <Trash2 size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}
