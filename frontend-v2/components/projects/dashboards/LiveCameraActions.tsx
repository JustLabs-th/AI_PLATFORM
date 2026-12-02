"use client";

import { Video } from "lucide-react";
import type { DashboardWidget } from "@/lib/dashboardsApi";
import { cameraSlotCount, liveWidgetsForEveryCamera, makeLiveWidgetsAuto } from "@/lib/liveCameras";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";
import { randomId } from "@/lib/uuid";

interface LiveCameraActionsProps {
  widgets: DashboardWidget[];
  edges: EdgeWithCameras[];
  onChange: (widgets: DashboardWidget[]) => void;
}

/**
 * Shortcuts for Live widgets on a dashboard that is shown on several Edges: add one for every camera position, or
 * turn the ones that name a single camera into "camera N of each Edge" so they play on every Edge.
 */
export function LiveCameraActions({ widgets, edges, onChange }: LiveCameraActionsProps) {
  const slots = cameraSlotCount(edges);
  const fixed = widgets.filter((w) => w.type === "live" && w.camera_key && !w.camera_slot);
  const preview = makeLiveWidgetsAuto(widgets, edges);

  return (
    <div className="dropdown dropdown-end">
      <button type="button" tabIndex={0} className="btn btn-ghost btn-sm">
        <Video size={14} /> Live cameras
      </button>
      <div tabIndex={0} className="dropdown-content z-20 mt-1 w-80 rounded-box border border-base-300 bg-base-100 p-3 shadow">
        <p className="text-xs text-base-content/60">
          A dashboard is shown on several Edges, and a Live widget that names one camera only works on the Edge that has
          it. A Live widget set to <span className="font-semibold">Camera N of each Edge</span> plays that Edge&apos;s own
          camera N.
        </p>
        <div className="mt-3 flex flex-col gap-2">
          <button
            type="button"
            className="btn btn-outline btn-sm justify-start"
            onClick={() => onChange([...widgets, ...liveWidgetsForEveryCamera(slots, randomId)])}
          >
            Add a Live widget for each of {slots} camera{slots === 1 ? "" : "s"}
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm justify-start"
            disabled={preview.converted === 0}
            title={fixed.length === 0 ? "No Live widget names a single camera" : undefined}
            onClick={() => onChange(preview.widgets)}
          >
            Make {preview.converted} fixed Live widget{preview.converted === 1 ? "" : "s"} play on every Edge
          </button>
          {preview.unresolved.length > 0 && (
            <p className="text-xs text-warning">
              No Edge reports {preview.unresolved.join(", ")}, so {preview.unresolved.length === 1 ? "that widget" : "those widgets"} stay
              as they are.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
