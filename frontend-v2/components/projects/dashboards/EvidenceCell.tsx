"use client";

import { useState } from "react";
import { Film } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import type { EventEvidence } from "@/lib/eventsApi";
import type { EvidenceKind } from "@/lib/dashboardsApi";

export const EVIDENCE_LABEL: Record<EvidenceKind, string> = {
  snapshot: "Snapshot",
  object_crop: "Object crop",
  video: "Video",
};

/** One evidence item in a table row: a thumbnail (or video button) that opens full size. */
export function EvidenceCell({ kind, item }: { kind: EvidenceKind; item?: EventEvidence }) {
  const [open, setOpen] = useState(false);

  if (!item) return <span className="text-xs text-base-content/35">—</span>;
  if (item.status !== "ready" || !item.url) {
    return <span className="badge badge-ghost badge-sm">{item.status}</span>;
  }

  const isVideo = kind === "video" || item.content_type.startsWith("video/");
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Open ${EVIDENCE_LABEL[kind]}`}
        className="block overflow-hidden rounded-field border border-base-300 bg-base-300 hover:border-primary"
      >
        {isVideo ? (
          <span className="flex h-12 w-20 items-center justify-center gap-1 text-xs text-base-content/70">
            <Film size={14} /> Play
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- presigned URL
          <img src={item.url} alt={EVIDENCE_LABEL[kind]} loading="lazy" className="h-12 w-20 object-cover" />
        )}
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={EVIDENCE_LABEL[kind]} widthClass="max-w-4xl">
        {open &&
          (isVideo ? (
            <video src={item.url} controls autoPlay className="max-h-[70vh] w-full rounded-field bg-base-300" />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element -- presigned URL
            <img
              src={item.url}
              alt={EVIDENCE_LABEL[kind]}
              className="max-h-[70vh] w-full rounded-field bg-base-300 object-contain"
            />
          ))}
      </Dialog>
    </>
  );
}
