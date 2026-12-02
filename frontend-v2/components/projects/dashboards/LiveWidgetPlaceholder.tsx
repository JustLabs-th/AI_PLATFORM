import { Video } from "lucide-react";
import type { DashboardWidget } from "@/lib/dashboardsApi";
import { liveCameraLabel } from "@/lib/liveCameras";

/** live widget in the frontend: the stream only plays on the Edge display. */
export function LiveWidgetPlaceholder({ widget }: { widget: DashboardWidget }) {
  return (
    <div className="grid aspect-video place-items-center rounded-field border border-dashed border-base-300 bg-base-200 text-center">
      <div className="flex flex-col items-center gap-1 px-4 text-sm text-base-content/60">
        <Video size={22} />
        <span>
          Live <span className="font-mono">{liveCameraLabel(widget)}</span>
          {widget.live_mode === "ai" ? " with AI overlay" : ""}
        </span>
        <span className="text-xs text-base-content/45">Plays on the Edge display (:9090/display)</span>
      </div>
    </div>
  );
}
