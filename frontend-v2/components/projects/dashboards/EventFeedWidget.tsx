"use client";

import { useEffect, useState } from "react";
import { listEventEvidence, listEvents, type WorkflowEvent } from "@/lib/eventsApi";
import type { DashboardWidget } from "@/lib/dashboardsApi";

/** latest_evidence: the newest Event and its crop or snapshot. */
export function EventFeedWidget({
  projectKey,
  widget,
}: {
  projectKey: string;
  widget: DashboardWidget;
}) {
  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [image, setImage] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const limit = 1;

    // microtask-deferred (react-hooks/set-state-in-effect) — house pattern.
    Promise.resolve().then(async () => {
      if (!active) return;
      setLoading(true);
      try {
        const res = await listEvents(projectKey, { eventType: widget.event_type, limit, offset: 0 });
        if (!active) return;
        setEvents(res.events);
        if (widget.type === "latest_evidence" && res.events[0]) {
          const ev = await listEventEvidence(projectKey, res.events[0].event_id).catch(() => []);
          if (active) {
            setImage(
              ev.find((e) => e.kind === "object_crop")?.url ||
                ev.find((e) => e.kind === "snapshot")?.url ||
                ""
            );
          }
        }
      } catch {
        if (active) setEvents([]);
      } finally {
        if (active) setLoading(false);
      }
    });

    return () => {
      active = false;
    };
  }, [projectKey, widget]);

  if (loading) {
    return (
      <div className="flex h-40 items-center justify-center">
        <span className="loading loading-spinner loading-sm text-primary" />
      </div>
    );
  }
  if (events.length === 0) {
    return <p className="py-10 text-center text-sm text-base-content/40">No matching Events.</p>;
  }

  const ev = events[0];
  return (
    <div className="flex flex-col gap-2">
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element -- presigned URL
        <img
          src={image}
          alt="Latest Event evidence"
          className="h-52 w-full rounded-field bg-black object-contain"
        />
      ) : (
        <div className="grid h-40 place-items-center rounded-field bg-base-200 text-sm text-base-content/40">
          No image evidence
        </div>
      )}
      <p className="text-xs text-base-content/60">
        {new Date(ev.occurred_at).toLocaleString()} · {ev.edge_name || ev.edge_key}
      </p>
    </div>
  );
}
