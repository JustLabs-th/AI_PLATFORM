"use client";

import { Camera, Eraser, Plus, RefreshCw, Square, Trash2, Undo2, Video } from "lucide-react";
import type { useCameraFrame } from "@/hooks/useCameraFrame";
import { randomId } from "@/lib/uuid";

type CameraFrame = ReturnType<typeof useCameraFrame>;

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
const round3 = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;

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
  const mediaStream = frame.liveStream;
  const hasBackground = Boolean(mediaStream || frame.frameUrl);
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

  const addPoint = (idx: number, e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = round3((e.clientX - r.left) / r.width);
    const y = round3((e.clientY - r.top) / r.height);
    patch(idx, { polygon: [...zones[idx].polygon, [x, y]] });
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

      {directRtsp ? (
        <div role="alert" className="alert alert-info py-2 text-xs">
          <span>Live preview isn&apos;t available for Direct RTSP. Draw zones on the grid below.</span>
        </div>
      ) : !hasLiveCamera ? (
        <div role="alert" className="alert alert-warning py-2 text-xs">
          <span>Select an Edge and camera above to load a frame for drawing zones.</span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {frame.mode === "live" ? (
            <button type="button" onClick={() => void frame.stopLiveView()} className="btn btn-outline btn-xs">
              <Square size={12} /> Stop live
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={frame.capture}
                disabled={frame.mode !== "idle"}
                className="btn btn-outline btn-xs"
              >
                {frame.mode === "grabbing" ? (
                  <span className="loading loading-spinner loading-xs" />
                ) : (
                  <RefreshCw size={12} />
                )}
                {frame.frameUrl ? "Refresh frame" : "Capture frame"}
              </button>
              <button
                type="button"
                onClick={frame.startLiveView}
                disabled={frame.mode !== "idle"}
                className="btn btn-ghost btn-xs"
              >
                <Video size={12} /> Live view
              </button>
            </>
          )}
          <span className="text-base-content/50">
            {frame.mode === "live"
              ? `Streaming — stops by itself after ${frame.liveLimitSeconds}s and keeps the last frame.`
              : frame.mode === "grabbing"
                ? "Grabbing one frame…"
                : "Drawing on a still frame; the camera stream is closed."}
          </span>
          {frame.error && (
            <span role="alert" className="text-error">
              {frame.error} Zones can still be drawn on the grid.
            </span>
          )}
        </div>
      )}

      {zones.length === 0 ? (
        <div className="rounded-box border border-dashed border-base-300 p-6 text-center text-xs text-base-content/50">
          No detection zones — add one to draw an ROI polygon on the camera frame.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {zones.map((zone, idx) => {
            const color = zone.color || ZONE_COLORS[idx % ZONE_COLORS.length];
            const poly = Array.isArray(zone.polygon) ? zone.polygon : [];
            const points = poly.map(([x, y]) => `${x * 100},${y * 100}`).join(" ");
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

                <div
                  onClick={(e) => addPoint(idx, e)}
                  className="relative w-full cursor-crosshair overflow-hidden rounded-field border-2 select-none"
                  style={{ borderColor: color, aspectRatio: hasBackground ? undefined : "16 / 9" }}
                >
                  {mediaStream ? (
                    <video
                      ref={(el) => {
                        if (el && el.srcObject !== mediaStream) el.srcObject = mediaStream;
                      }}
                      autoPlay
                      playsInline
                      muted
                      className="block w-full"
                    />
                  ) : frame.frameUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a local data: URL, nothing for next/image to optimize
                    <img src={frame.frameUrl} alt={`${cameraLabel} frame`} draggable={false} className="block w-full" />
                  ) : (
                    <div
                      className="absolute inset-0 opacity-60"
                      style={{
                        backgroundImage: "radial-gradient(#334155 1px, transparent 1px)",
                        backgroundSize: "20px 20px",
                      }}
                    />
                  )}
                  {!hasBackground && frame.mode !== "idle" && (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <span className="loading loading-spinner loading-sm text-primary-content" />
                    </div>
                  )}

                  <div className="absolute top-2 left-2 flex items-center gap-1 rounded-field bg-[#0f172acc] px-1.5 py-0.5">
                    <Camera size={12} style={{ color }} />
                    <span className="font-mono text-[0.65rem] font-bold text-white">
                      {cameraLabel} · {zone.name}
                    </span>
                  </div>

                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="pointer-events-none absolute inset-0 h-full w-full"
                  >
                    {poly.length > 0 && (
                      <polygon
                        points={points}
                        fill={`${color}26`}
                        stroke={color}
                        strokeWidth="0.5"
                        vectorEffect="non-scaling-stroke"
                        strokeDasharray={poly.length < 3 ? "1.5 1.5" : undefined}
                      />
                    )}
                    {poly.map(([x, y], p) => (
                      <g key={p}>
                        <circle
                          cx={x * 100}
                          cy={y * 100}
                          r="1.4"
                          fill={color}
                          stroke="#fff"
                          strokeWidth="0.35"
                          vectorEffect="non-scaling-stroke"
                        />
                        <text
                          x={x * 100 + 1.8}
                          y={y * 100 - 1.8}
                          fill="#fff"
                          fontSize="2.6"
                          fontWeight="bold"
                        >
                          {p + 1}
                        </text>
                      </g>
                    ))}
                  </svg>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
