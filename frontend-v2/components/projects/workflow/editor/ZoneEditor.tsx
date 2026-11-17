"use client";

import { Eraser, Plus, Trash2, Undo2 } from "lucide-react";
import { randomId } from "@/lib/uuid";
import { CameraFrameControls, PolygonCanvas, type CameraFrame } from "./CameraFrameCanvas";

export interface CameraZone {
  id: string;
  name: string;
  color?: string;
  polygon: number[][]; // [[x,y], ...] normalized 0–1
  min_dwell_sec?: number;
  trigger_mode?: "entry" | "occupancy";
}

export const ZONE_COLORS = ["#6d28d9", "#f59e0b", "#34d399", "#a78bfa", "#f87171", "#60a5fa"];
const FULL_BOX: number[][] = [
  [0.1, 0.1],
  [0.9, 0.1],
  [0.9, 0.9],
  [0.1, 0.9],
];
const CENTER_ROI: number[][] = [
  [0.25, 0.25],
  [0.75, 0.25],
  [0.75, 0.75],
  [0.25, 0.75],
];

interface ZoneEditorProps {
  cameraLabel: string;
  frame: CameraFrame;
  hasLiveCamera: boolean;
  directRtsp: boolean;
  zones: CameraZone[];
  onChange: (zones: CameraZone[]) => void;
}

/**
 * Multi-zone ROI editor — one interactive canvas per zone, drawn over a still
 * frame of the camera (a short-lived live view on demand; a dot grid when
 * there is no frame). Matches `frontend`'s CameraToolProperties: per-zone
 * dwell + trigger mode, default box polygon, numbered vertices, normalized
 * 0–1 points.
 */
export function ZoneEditor({
  cameraLabel,
  frame,
  hasLiveCamera,
  directRtsp,
  zones,
  onChange,
}: ZoneEditorProps) {
  const patch = (idx: number, next: Partial<CameraZone>) =>
    onChange(zones.map((z, i) => (i === idx ? { ...z, ...next } : z)));

  const addZone = () => {
    const i = zones.length;
    onChange([
      ...zones,
      {
        id: `zone-${randomId().slice(0, 8)}`,
        name: `Zone ${i + 1}`,
        color: ZONE_COLORS[i % ZONE_COLORS.length],
        polygon: FULL_BOX.map((p) => [...p]),
        min_dwell_sec: 1,
        trigger_mode: "entry",
      },
    ]);
  };


  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold">
          Camera Detection Zones &amp; ROIs ({zones.length})
        </span>
        <button type="button" onClick={addZone} className="btn btn-primary btn-xs">
          <Plus size={12} /> Add zone
        </button>
      </div>

      <CameraFrameControls frame={frame} hasLiveCamera={hasLiveCamera} directRtsp={directRtsp} subject="zones" />

      {zones.length === 0 ? (
        <div className="rounded-box border border-dashed border-base-300 p-6 text-center text-xs text-base-content/50">
          No detection zones — add one to draw an ROI polygon on the camera frame.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {zones.map((zone, idx) => {
            const color = zone.color || ZONE_COLORS[idx % ZONE_COLORS.length];
            const poly = Array.isArray(zone.polygon) ? zone.polygon : [];
            return (
              <div key={zone.id} className="rounded-box border border-base-300 p-2">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span
                    className="h-3 w-3 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  <input
                    type="text"
                    value={zone.name}
                    onChange={(e) => patch(idx, { name: e.target.value })}
                    className="input input-xs min-w-0 flex-1"
                  />
                  <label className="flex items-center gap-1 text-[0.7rem] text-base-content/55">
                    Dwell
                    <input
                      type="number"
                      min={0}
                      max={3600}
                      step={0.5}
                      value={zone.min_dwell_sec ?? 1}
                      onChange={(e) =>
                        patch(idx, { min_dwell_sec: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="input input-xs w-16"
                    />
                    s
                  </label>
                  <select
                    value={zone.trigger_mode || "entry"}
                    onChange={(e) =>
                      patch(idx, { trigger_mode: e.target.value as "entry" | "occupancy" })
                    }
                    className="select select-xs w-32"
                  >
                    <option value="entry">Zone entry</option>
                    <option value="occupancy">Present in ROI</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => onChange(zones.filter((_, i) => i !== idx))}
                    aria-label="Remove zone"
                    className="btn btn-ghost btn-square btn-xs text-error"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>

                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1">
                  <span className="text-[0.7rem] text-base-content/50">
                    Click the frame to add points ({poly.length})
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => patch(idx, { polygon: FULL_BOX.map((p) => [...p]) })}
                      className="btn btn-ghost btn-xs"
                    >
                      Full
                    </button>
                    <button
                      type="button"
                      onClick={() => patch(idx, { polygon: CENTER_ROI.map((p) => [...p]) })}
                      className="btn btn-ghost btn-xs"
                    >
                      Center
                    </button>
                    <button
                      type="button"
                      onClick={() => patch(idx, { polygon: poly.slice(0, -1) })}
                      disabled={poly.length === 0}
                      className="btn btn-ghost btn-xs"
                    >
                      <Undo2 size={12} /> Undo
                    </button>
                    <button
                      type="button"
                      onClick={() => patch(idx, { polygon: [] })}
                      disabled={poly.length === 0}
                      className="btn btn-ghost btn-xs text-error"
                    >
                      <Eraser size={12} /> Clear
                    </button>
                  </div>
                </div>

                <PolygonCanvas
                  frame={frame}
                  label={`${cameraLabel} · ${zone.name}`}
                  color={color}
                  polygon={poly}
                  onAddPoint={(point) => patch(idx, { polygon: [...poly, point] })}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
