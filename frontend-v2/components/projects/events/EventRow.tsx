"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { listEventEvidence, type EventEvidence, type WorkflowEvent } from "@/lib/eventsApi";
import { mergeEvidence, shouldPollEvidence } from "@/lib/mergeEvidence";

const PERSISTENCE_BADGE: Record<string, string> = {
  full_payload: "badge-success",
  aggregate_only: "badge-info",
  none: "badge-ghost",
};

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return iso;
  }
}

interface EventRowProps {
  projectKey: string;
  event: WorkflowEvent;
  selected: boolean;
  onToggleSelected: () => void;
}

export function EventRow({ projectKey, event, selected, onToggleSelected }: EventRowProps) {
  const [open, setOpen] = useState(false);
  const [evidence, setEvidence] = useState<EventEvidence[] | null>(null);
  const [evidenceLoading, setEvidenceLoading] = useState(false);

  const camera =
    (typeof event.payload?.camera_key === "string" && event.payload.camera_key) ||
    event.source?.camera_id ||
    "—";
  const hasPayload = event.payload != null;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && evidence === null) {
      setEvidenceLoading(true);
      listEventEvidence(projectKey, event.event_id)
        .then(setEvidence)
        .catch(() => setEvidence([]))
        .finally(() => setEvidenceLoading(false));
    }
  };

  // Evidence (snapshot/clip) is generated asynchronously after ingestion —
  // keep polling while expanded until a video shows up, same as v1's
  // EventHistoryTab EventRow.
  // The interval depends only on `open`: re-creating it on every result restarted the timer,
  // and each poll's fresh presigned URL made the thumbnail reload. It stops once a video is
  // ready or after EVIDENCE_POLL_MAX_MS, and ready items keep their URL (mergeEvidence).
  const evidenceRef = useRef(evidence);
  evidenceRef.current = evidence;
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (!shouldPollEvidence(evidenceRef.current, Date.now() - startedAt)) {
        window.clearInterval(timer);
        return;
      }
      listEventEvidence(projectKey, event.event_id)
        .then((items) => {
          if (cancelled) return;
          setEvidence((prev) => mergeEvidence(prev, items));
        })
        .catch(() => {});
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, event.event_id, projectKey]);

  return (
    <>
      <tr className="cursor-pointer hover:bg-base-200/50" onClick={toggle}>
        <td className="w-8" onClick={(e) => e.stopPropagation()}>
          <input
            type="checkbox"
            className="checkbox checkbox-xs"
            checked={selected}
            onChange={onToggleSelected}
            aria-label={`Select event ${event.event_id}`}
          />
        </td>
        <td className="w-8">
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </td>
        <td className="font-medium">{event.event_type}</td>
        <td className="whitespace-nowrap text-base-content/70">{formatDateTime(event.occurred_at)}</td>
        <td className="font-mono text-xs">{camera}</td>
        <td className="truncate">{event.edge_name || event.edge_key || event.edge_id}</td>
        <td className="font-mono text-xs">{event.source?.tool_key || "—"}</td>
        <td className="font-mono text-xs">v{event.schema_version}</td>
        <td>
          <span
            className={`badge badge-xs ${PERSISTENCE_BADGE[event.persistence_mode] ?? "badge-ghost"}`}
          >
            {event.persistence_mode}
          </span>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={9} className="bg-base-200/40">
            <div className="flex flex-col gap-3 px-2 py-3">
              <div>
                <p className="mb-1 font-mono text-[0.65rem] tracking-wide text-base-content/45 uppercase">
                  Evidence
                </p>
                {evidenceLoading ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : !evidence || evidence.length === 0 ? (
                  <p className="text-xs text-base-content/40">
                    Evidence is processing or was not requested.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {evidence.map((ev) =>
                      ev.url && ev.kind === "video" ? (
                        <video
                          key={ev.id}
                          src={ev.url}
                          controls
                          className="h-32 rounded-field border border-base-300"
                        />
                      ) : ev.url ? (
                        // eslint-disable-next-line @next/next/no-img-element -- presigned URL
                        <img
                          key={ev.id}
                          src={ev.url}
                          alt={ev.kind}
                          className="h-32 rounded-field border border-base-300 object-cover"
                        />
                      ) : (
                        <span key={ev.id} className="badge badge-ghost badge-sm">
                          {ev.kind} · {ev.status}
                        </span>
                      )
                    )}
                  </div>
                )}
              </div>

              {hasPayload && (
                <div>
                  <p className="mb-1 font-mono text-[0.65rem] tracking-wide text-base-content/45 uppercase">
                    Payload
                  </p>
                  <pre className="max-h-64 overflow-auto rounded-field bg-base-100 p-3 font-mono text-xs">
                    {JSON.stringify(event.payload, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
