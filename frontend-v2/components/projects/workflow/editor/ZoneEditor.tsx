"use client";

import { useState } from "react";
import { Eraser, Plus, Trash2, Undo2 } from "lucide-react";
import { randomId } from "@/lib/uuid";
import { activeZoneIndex, incompleteZones, MIN_ZONE_POINTS, zonePointCount } from "@/lib/workflowEditor/zones";
import { CameraFrameControls, ZonesCanvas, type CameraFrame } from "./CameraFrameCanvas";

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
 * Detection zones of one camera, all drawn on a single frame. One zone at a time is being drawn (chosen from the
 * list or by clicking its name on the frame): clicks on the frame add points to it, the others stay visible with
 * their names. Per zone: dwell time and trigger mode. Points are normalized 0–1. A new zone starts empty; Full and
 * Center are shortcuts for the zone being drawn.
 */
export function ZoneEditor({ cameraLabel, frame, hasLiveCamera, directRtsp, zones, onChange }: ZoneEditorProps) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIndex = activeZoneIndex(zones, activeId);
  const active = zones[activeIndex];
  const colorOf = (zone: CameraZone, idx: number) => zone.color || ZONE_COLORS[idx % ZONE_COLORS.length];
  const polygonOf = (zone: CameraZone) => (Array.isArray(zone.polygon) ? zone.polygon : []);

  const patch = (idx: number, next: Partial<CameraZone>) =>
    onChange(zones.map((z, i) => (i === idx ? { ...z, ...next } : z)));

  const addZone = () => {
    const i = zones.length;
    const id = `zone-${randomId().slice(0, 8)}`;
    onChange([
      ...zones,
      {
        id,
        name: `Zone ${i + 1}`,
        color: ZONE_COLORS[i % ZONE_COLORS.length],
        polygon: [],
        min_dwell_sec: 1,
        trigger_mode: "entry",
      },
    ]);
    setActiveId(id);
  };

  const incomplete = incompleteZones(zones.map((z) => ({ ...z, polygon: polygonOf(z) })));
  const poly = active ? polygonOf(active) : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold">Camera Detection Zones &amp; ROIs ({zones.length})</span>
        <button type="button" onClick={addZone} className="btn btn-primary btn-xs">
          <Plus size={12} /> Add zone
        </button>
      </div>

      <CameraFrameControls frame={frame} hasLiveCamera={hasLiveCamera} directRtsp={directRtsp} subject="zones" />

      {zones.length === 0 ? (
        <div className="rounded-box border border-dashed border-base-300 p-6 text-center text-xs text-base-content/50">
          No detection zones — add one, then click the camera frame to draw it.
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-1">
            <span className="flex items-center gap-1.5 text-[0.7rem] text-base-content/60">
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: colorOf(active, activeIndex) }} />
              Drawing <span className="font-semibold text-base-content">{active.name}</span> — click the frame to add
              points ({poly.length})
            </span>
            <div className="flex gap-1">
              <button type="button" onClick={() => patch(activeIndex, { polygon: FULL_BOX.map((p) => [...p]) })} className="btn btn-ghost btn-xs">
                Full
              </button>
              <button type="button" onClick={() => patch(activeIndex, { polygon: CENTER_ROI.map((p) => [...p]) })} className="btn btn-ghost btn-xs">
                Center
              </button>
              <button
                type="button"
                onClick={() => patch(activeIndex, { polygon: poly.slice(0, -1) })}
                disabled={poly.length === 0}
                className="btn btn-ghost btn-xs"
              >
                <Undo2 size={12} /> Undo
              </button>
              <button
                type="button"
                onClick={() => patch(activeIndex, { polygon: [] })}
                disabled={poly.length === 0}
                className="btn btn-ghost btn-xs text-error"
              >
                <Eraser size={12} /> Clear
              </button>
            </div>
          </div>

          <ZonesCanvas
            frame={frame}
            label={cameraLabel}
            zones={zones.map((z, i) => ({ id: z.id, name: z.name, color: colorOf(z, i), polygon: polygonOf(z) }))}
            activeIndex={activeIndex}
            onAddPoint={(point) => patch(activeIndex, { polygon: [...poly, point] })}
            onSelect={(i) => setActiveId(zones[i].id)}
          />

          {incomplete.length > 0 && (
            <p role="alert" className="text-[0.7rem] text-warning">
              {incomplete.map((z) => z.name).join(", ")} {incomplete.length === 1 ? "needs" : "need"} at least{" "}
              {MIN_ZONE_POINTS} points: finish drawing {incomplete.length === 1 ? "it" : "them"} or remove{" "}
              {incomplete.length === 1 ? "it" : "them"}.
            </p>
          )}

          <ul className="flex flex-col gap-1.5">
            {zones.map((zone, idx) => {
              const isActive = idx === activeIndex;
              const points = zonePointCount({ ...zone, polygon: polygonOf(zone) });
              return (
                <li
                  key={zone.id}
                  onClick={() => setActiveId(zone.id)}
                  className={`flex cursor-pointer flex-wrap items-center gap-2 rounded-box border p-2 ${
                    isActive ? "border-primary bg-primary/5" : "border-base-300"
                  }`}
                >
                  <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: colorOf(zone, idx) }} />
                  <input
                    type="text"
                    value={zone.name}
                    onChange={(e) => patch(idx, { name: e.target.value })}
                    aria-label={`Name of zone ${idx + 1}`}
                    className="input input-xs min-w-0 flex-1"
                  />
                  <span
                    className={`font-mono text-[0.65rem] ${points < MIN_ZONE_POINTS ? "text-warning" : "text-base-content/50"}`}
                    title={points < MIN_ZONE_POINTS ? `Needs at least ${MIN_ZONE_POINTS} points` : undefined}
                  >
                    {points} pt
                  </span>
                  <label className="flex items-center gap-1 text-[0.7rem] text-base-content/55">
                    Dwell
                    <input
                      type="number"
                      min={0}
                      max={3600}
                      step={0.5}
                      value={zone.min_dwell_sec ?? 1}
                      onChange={(e) => patch(idx, { min_dwell_sec: Math.max(0, Number(e.target.value) || 0) })}
                      className="input input-xs w-16"
                    />
                    s
                  </label>
                  <select
                    value={zone.trigger_mode || "entry"}
                    onChange={(e) => patch(idx, { trigger_mode: e.target.value as "entry" | "occupancy" })}
                    className="select select-xs w-32"
                  >
                    <option value="entry">Zone entry</option>
                    <option value="occupancy">Present in ROI</option>
                  </select>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange(zones.filter((_, i) => i !== idx));
                    }}
                    aria-label={`Remove ${zone.name}`}
                    className="btn btn-ghost btn-square btn-xs text-error"
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
