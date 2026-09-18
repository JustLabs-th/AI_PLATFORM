"use client";

import { Trash2 } from "lucide-react";
import type { Annotation } from "@/lib/imagesApi";
import type { Label } from "@/lib/labelsApi";

const DEFAULT_COLOR = "#6d28d9"; // --color-primary (tianyan)

interface AnnotationSidePanelProps {
  labels: Label[];
  armedLabelId: string | null;
  onArmLabel: (labelId: string) => void;
  annotations: Annotation[];
  selectedAnnotationId: string | null;
  onSelectAnnotation: (id: string | null) => void;
  onDeleteAnnotation: (id: string) => void;
}

/**
 * "Armed" label = which label a newly drawn box gets (click a swatch to
 * arm it, then drag on the canvas). Separate from *selecting* an existing
 * annotation (click its row, or its box on the canvas) to delete it —
 * arming doesn't touch existing boxes, selecting doesn't start a new draw.
 */
export function AnnotationSidePanel({
  labels,
  armedLabelId,
  onArmLabel,
  annotations,
  selectedAnnotationId,
  onSelectAnnotation,
  onDeleteAnnotation,
}: AnnotationSidePanelProps) {
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-box border border-base-300 bg-base-100 p-3">
        <p className="mb-2 font-mono text-[0.65rem] tracking-wide text-base-content/45 uppercase">
          Drawing label
        </p>
        {labels.length === 0 ? (
          <p className="text-xs text-base-content/40">
            No labels defined yet — add one from the Datasets page.
          </p>
        ) : (
          <div className="flex max-h-48 flex-wrap gap-1.5 overflow-y-auto">
            {labels.map((label) => (
              <button
                key={label.id}
                type="button"
                onClick={() => onArmLabel(label.id)}
                className={`flex items-center gap-1.5 rounded-field border px-2 py-1 text-xs ${
                  armedLabelId === label.id
                    ? "border-primary bg-primary/10"
                    : "border-base-300 hover:bg-base-200"
                }`}
              >
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: label.color ?? DEFAULT_COLOR }}
                />
                {label.name}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-box border border-base-300 bg-base-100">
        <p className="border-b border-base-300 px-3 py-2 text-sm font-semibold">
          Annotations
          <span className="ml-1.5 font-mono text-xs font-normal text-base-content/40">
            {annotations.length}
          </span>
        </p>
        <ul className="flex flex-col gap-0.5 p-2">
          {annotations.length === 0 && (
            <li className="px-2 py-3 text-center text-xs text-base-content/40">
              Drag on the image to draw a box.
            </li>
          )}
          {annotations.map((a) => (
            <li
              key={a.id}
              onClick={() => onSelectAnnotation(a.id === selectedAnnotationId ? null : a.id)}
              className={`flex cursor-pointer items-center gap-2 rounded-field px-2 py-1.5 text-sm ${
                a.id === selectedAnnotationId ? "bg-primary/10" : "hover:bg-base-200"
              }`}
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{
                  backgroundColor:
                    labels.find((l) => l.id === a.label_id)?.color ?? DEFAULT_COLOR,
                }}
              />
              <span className="min-w-0 flex-1 truncate">{a.label_name || "Unlabeled"}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteAnnotation(a.id);
                }}
                aria-label="Delete annotation"
                className="btn btn-ghost btn-square btn-xs text-base-content/40 hover:text-error"
              >
                <Trash2 size={12} />
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
