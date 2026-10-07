"use client";

import { Pencil, Trash2 } from "lucide-react";
import type { DashboardWidget } from "@/lib/dashboardsApi";
import { AnalyticsWidget } from "./AnalyticsWidget";
import { EventFeedWidget } from "./EventFeedWidget";
import { EventTableWidget } from "./EventTableWidget";
import { LiveWidgetPlaceholder } from "./LiveWidgetPlaceholder";

const SPAN: Record<number, string> = {
  3: "md:col-span-3",
  4: "md:col-span-4",
  6: "md:col-span-6",
  8: "md:col-span-8",
  12: "md:col-span-12",
};

interface DashboardWidgetCardProps {
  projectKey: string;
  widget: DashboardWidget;
  timeRange: string;
  editing: boolean;
  onEdit: () => void;
  onDelete: () => void;
}

export function DashboardWidgetCard({
  projectKey,
  widget,
  timeRange,
  editing,
  onEdit,
  onDelete,
}: DashboardWidgetCardProps) {

  return (
    <div
      className={`col-span-12 flex flex-col rounded-box border border-base-300 bg-base-100 p-4 ${SPAN[widget.width] ?? "md:col-span-4"}`}
    >
      <div className="mb-2 flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{widget.title}</p>
        <span className="badge badge-ghost badge-sm shrink-0">
          {widget.type === "live" ? widget.camera_key || "Live" : widget.event_type || "All Events"}
        </span>
        {editing && (
          <>
            <button type="button" onClick={onEdit} aria-label="Edit widget" className="btn btn-ghost btn-square btn-xs">
              <Pencil size={13} />
            </button>
            <button
              type="button"
              onClick={onDelete}
              aria-label="Delete widget"
              className="btn btn-ghost btn-square btn-xs text-error"
            >
              <Trash2 size={13} />
            </button>
          </>
        )}
      </div>

      {widget.type === "live" ? (
        <LiveWidgetPlaceholder widget={widget} />
      ) : widget.type === "table" ? (
        <EventTableWidget projectKey={projectKey} widget={widget} />
      ) : widget.type === "latest_evidence" ? (
        <EventFeedWidget projectKey={projectKey} widget={widget} />
      ) : (
        <AnalyticsWidget projectKey={projectKey} widget={widget} timeRange={timeRange} />
      )}
    </div>
  );
}
