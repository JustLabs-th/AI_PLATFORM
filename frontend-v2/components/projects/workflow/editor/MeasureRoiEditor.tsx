"use client";

import { Eraser, Undo2 } from "lucide-react";
import { useCameraFrame } from "@/hooks/useCameraFrame";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";
import { DEFAULT_LINE_ROI, edgeCameraId, nodeKeyOf } from "@/lib/workflowEditor/measureConfig";
import type { FlowData, FlowNode, JsonMap } from "@/lib/workflowEditor/types";
import { CameraFrameControls, PolygonCanvas } from "./CameraFrameCanvas";
import { ZONE_COLORS } from "./ZoneEditor";

interface MeasureRoiEditorProps {
  projectKey: string;
  cameraNode: FlowNode<FlowData> | undefined;
  edges: EdgeWithCameras[];
  roi: number[][];
  onChange: (roi: number[][]) => void;
}

/**
 * The line search ROI, drawn on a still frame of the Measure node's camera.
 * The Edge searches the rectangle enclosing this polygon, so a band across
 * the line is all it needs.
 */
export function MeasureRoiEditor({ projectKey, cameraNode, edges, roi, onChange }: MeasureRoiEditorProps) {
  const cameraConfig = (cameraNode?.data.config as JsonMap | undefined) ?? {};
  const liveCameraId = cameraNode ? edgeCameraId(cameraConfig, edges) : "";
  const frame = useCameraFrame(projectKey, liveCameraId);
  const label = String(cameraConfig.camera_key || (cameraNode ? nodeKeyOf(cameraNode) : "camera"));

  return (
    <div className="flex flex-col gap-2">
      <CameraFrameControls
        frame={frame}
        hasLiveCamera={Boolean(liveCameraId)}
        directRtsp={cameraConfig.connection_mode === "direct_rtsp"}
        subject="the ROI"
      />
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="text-[0.7rem] text-base-content/50">
          Click the frame to add points ({roi.length}); the rectangle around them is searched.
        </span>
        <div className="flex gap-1">
          <button type="button" onClick={() => onChange(DEFAULT_LINE_ROI.map((p) => [...p]))} className="btn btn-ghost btn-xs">
            Middle band
          </button>
          <button type="button" onClick={() => onChange(roi.slice(0, -1))} disabled={roi.length === 0} className="btn btn-ghost btn-xs">
            <Undo2 size={12} /> Undo
          </button>
          <button type="button" onClick={() => onChange([])} disabled={roi.length === 0} className="btn btn-ghost btn-xs text-error">
            <Eraser size={12} /> Clear
          </button>
        </div>
      </div>
      <PolygonCanvas
        frame={frame}
        label={`${label} · line search ROI`}
        color={ZONE_COLORS[1]}
        polygon={roi}
        onAddPoint={(point) => onChange([...roi, point])}
      />
    </div>
  );
}
