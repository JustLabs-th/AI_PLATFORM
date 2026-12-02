"use client";

import { Camera, RefreshCw, Square, Video } from "lucide-react";
import type { useCameraFrame } from "@/hooks/useCameraFrame";
import { centroid } from "@/lib/workflowEditor/zones";

export type CameraFrame = ReturnType<typeof useCameraFrame>;

const round3 = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 1000) / 1000;

interface CameraFrameControlsProps {
  frame: CameraFrame;
  hasLiveCamera: boolean;
  directRtsp: boolean;
  /** What the author is drawing, for the fallback hints ("zones", "the ROI"). */
  subject: string;
}

/** Capture-a-still / live-view controls shared by the zone and ROI editors. */
export function CameraFrameControls({ frame, hasLiveCamera, directRtsp, subject }: CameraFrameControlsProps) {
  if (directRtsp) {
    return (
      <div role="alert" className="alert alert-info py-2 text-xs">
        <span>Live preview isn&apos;t available for Direct RTSP. Draw {subject} on the grid below.</span>
      </div>
    );
  }
  if (!hasLiveCamera) {
    return (
      <div role="alert" className="alert alert-warning py-2 text-xs">
        <span>Select an Edge and camera to load a frame for drawing {subject}.</span>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      {frame.mode === "live" ? (
        <button type="button" onClick={() => void frame.stopLiveView()} className="btn btn-outline btn-xs">
          <Square size={12} /> Stop live
        </button>
      ) : (
        <>
          <button type="button" onClick={frame.capture} disabled={frame.mode !== "idle"} className="btn btn-outline btn-xs">
            {frame.mode === "grabbing" ? <span className="loading loading-spinner loading-xs" /> : <RefreshCw size={12} />}
            {frame.frameUrl ? "Refresh frame" : "Capture frame"}
          </button>
          <button type="button" onClick={frame.startLiveView} disabled={frame.mode !== "idle"} className="btn btn-ghost btn-xs">
            <Video size={12} /> Live view
          </button>
        </>
      )}
      <span className="text-base-content/50">
        {frame.mode === "live"
          ? `Streaming — stops by itself after ${frame.liveLimitSeconds}s and keeps the last frame.`
          : frame.mode === "grabbing"
            ? "Grabbing one frame…"
            : frame.frameUrl && "Drawing on a still frame; the camera stream is closed."}
      </span>
      {frame.error && (
        <span role="alert" className="text-error">
          {frame.error} You can still draw on the grid.
        </span>
      )}
    </div>
  );
}

interface PolygonCanvasProps {
  frame: CameraFrame;
  /** Overlay label, e.g. "camera-1 · Zone 1". */
  label: string;
  /** Hex colour of the polygon; zones carry their own, the ROI uses the brand accent. */
  color: string;
  polygon: number[][];
  onAddPoint: (point: number[]) => void;
}

/**
 * A camera still (or live stream, or a dot grid when there is no frame) with
 * a click-to-add polygon drawn over it. Points are normalized 0–1.
 */
export function PolygonCanvas({ frame, label, color, polygon, onAddPoint }: PolygonCanvasProps) {
  const mediaStream = frame.liveStream;
  const hasBackground = Boolean(mediaStream || frame.frameUrl);
  const points = polygon.map(([x, y]) => `${x * 100},${y * 100}`).join(" ");

  return (
    <div
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        onAddPoint([round3((e.clientX - r.left) / r.width), round3((e.clientY - r.top) / r.height)]);
      }}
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
        <img src={frame.frameUrl} alt={`${label} frame`} draggable={false} className="block w-full" />
      ) : (
        <div
          className="absolute inset-0 opacity-60"
          style={{ backgroundImage: "radial-gradient(#334155 1px, transparent 1px)", backgroundSize: "20px 20px" }}
        />
      )}
      {!hasBackground && frame.mode !== "idle" && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="loading loading-spinner loading-sm text-primary-content" />
        </div>
      )}

      <div className="absolute top-2 left-2 flex items-center gap-1 rounded-field bg-[#0f172acc] px-1.5 py-0.5">
        <Camera size={12} style={{ color }} />
        <span className="font-mono text-[0.65rem] font-bold text-white">{label}</span>
      </div>

      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
        {polygon.length > 0 && (
          <polygon
            points={points}
            fill={`${color}26`}
            stroke={color}
            strokeWidth="0.5"
            vectorEffect="non-scaling-stroke"
            strokeDasharray={polygon.length < 3 ? "1.5 1.5" : undefined}
          />
        )}
        {polygon.map(([x, y], p) => (
          <g key={p}>
            <circle cx={x * 100} cy={y * 100} r="1.4" fill={color} stroke="#fff" strokeWidth="0.35" vectorEffect="non-scaling-stroke" />
            <text x={x * 100 + 1.8} y={y * 100 - 1.8} fill="#fff" fontSize="2.6" fontWeight="bold">
              {p + 1}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

export interface CanvasZone {
  id: string;
  name: string;
  color: string;
  polygon: number[][];
}

interface ZonesCanvasProps {
  frame: CameraFrame;
  /** Overlay label for the camera, e.g. "cam01". */
  label: string;
  zones: CanvasZone[];
  /** Index of the zone being drawn; -1 when there is none. */
  activeIndex: number;
  /** A click on the frame adds a point to the active zone. */
  onAddPoint: (point: number[]) => void;
  /** A click on another zone's name makes it the active one. */
  onSelect: (index: number) => void;
}

/**
 * One camera frame with every zone drawn on it at once. The active zone shows its numbered points and takes
 * the clicks; the others are drawn lighter with their names, so ten zones are still one picture to read.
 */
export function ZonesCanvas({ frame, label, zones, activeIndex, onAddPoint, onSelect }: ZonesCanvasProps) {
  const mediaStream = frame.liveStream;
  const hasBackground = Boolean(mediaStream || frame.frameUrl);
  const active = zones[activeIndex];

  return (
    <div
      onClick={(e) => {
        if (!active) return;
        const r = e.currentTarget.getBoundingClientRect();
        onAddPoint([round3((e.clientX - r.left) / r.width), round3((e.clientY - r.top) / r.height)]);
      }}
      className={`relative w-full overflow-hidden rounded-field border-2 select-none ${active ? "cursor-crosshair" : "cursor-not-allowed"}`}
      style={{ borderColor: active?.color ?? "var(--color-base-300)", aspectRatio: hasBackground ? undefined : "16 / 9" }}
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
        <img src={frame.frameUrl} alt={`${label} frame`} draggable={false} className="block w-full" />
      ) : (
        <div
          className="absolute inset-0 opacity-60"
          style={{ backgroundImage: "radial-gradient(#334155 1px, transparent 1px)", backgroundSize: "20px 20px" }}
        />
      )}
      {!hasBackground && frame.mode !== "idle" && (
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="loading loading-spinner loading-sm text-primary-content" />
        </div>
      )}

      <div className="absolute top-2 left-2 flex items-center gap-1 rounded-field bg-[#0f172acc] px-1.5 py-0.5">
        <Camera size={12} className="text-white" />
        <span className="font-mono text-[0.65rem] font-bold text-white">{label}</span>
      </div>

      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full">
        {zones.map((zone, index) => {
          if (zone.polygon.length === 0) return null;
          const isActive = index === activeIndex;
          return (
            <g key={zone.id}>
              <polygon
                points={zone.polygon.map(([x, y]) => `${x * 100},${y * 100}`).join(" ")}
                fill={zone.color}
                fillOpacity={isActive ? 0.22 : 0.12}
                stroke={zone.color}
                strokeOpacity={isActive ? 1 : 0.75}
                strokeWidth={isActive ? 0.6 : 0.4}
                vectorEffect="non-scaling-stroke"
                strokeDasharray={zone.polygon.length < 3 ? "1.5 1.5" : undefined}
              />
              {isActive &&
                zone.polygon.map(([x, y], p) => (
                  <g key={p}>
                    <circle cx={x * 100} cy={y * 100} r="1.4" fill={zone.color} stroke="#fff" strokeWidth="0.35" vectorEffect="non-scaling-stroke" />
                    <text x={x * 100 + 1.8} y={y * 100 - 1.8} fill="#fff" fontSize="2.6" fontWeight="bold">
                      {p + 1}
                    </text>
                  </g>
                ))}
            </g>
          );
        })}
      </svg>

      {zones.map((zone, index) => {
        const at = centroid(zone.polygon);
        if (!at) return null;
        const isActive = index === activeIndex;
        return (
          <button
            key={zone.id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(index);
            }}
            title={isActive ? `Drawing ${zone.name}` : `Draw ${zone.name}`}
            className="absolute max-w-[40%] -translate-x-1/2 -translate-y-1/2 truncate rounded-field px-1.5 py-0.5 font-mono text-[0.65rem] font-bold text-white"
            style={{
              left: `${at[0] * 100}%`,
              top: `${at[1] * 100}%`,
              backgroundColor: `${zone.color}${isActive ? "f2" : "b3"}`,
              outline: isActive ? "2px solid #fff" : "none",
            }}
          >
            {zone.name}
          </button>
        );
      })}
    </div>
  );
}
