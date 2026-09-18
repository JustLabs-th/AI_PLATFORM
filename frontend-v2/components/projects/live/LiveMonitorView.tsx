"use client";

import { useEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import { useCameraLivePreview } from "@/hooks/useCameraLivePreview";
import type { EdgeCameraStatus } from "@/lib/projectEdgesApi";
import type { WorkflowDeployment } from "@/lib/deploymentsApi";

type Mode = "raw" | "ai";

interface LiveMonitorViewProps {
  projectKey: string;
  deployment: WorkflowDeployment;
  cameras: EdgeCameraStatus[];
}

/**
 * WebRTC video straight from the Edge, with the DeepStream overlay
 * (detections + zones) drawn on top in AI mode. Keyed by `deployment.id`
 * in the page so switching deployments tears the session down.
 */
export function LiveMonitorView({ projectKey, deployment, cameras }: LiveMonitorViewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraId, setCameraId] = useState(cameras[0]?.id ?? "");
  const [mode, setMode] = useState<Mode>("ai");
  const [aspect, setAspect] = useState(16 / 9);

  const { previewState, previewError, mediaStream, overlay, startLive, stopLive } =
    useCameraLivePreview(projectKey);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = mediaStream;
  }, [mediaStream]);

  useEffect(
    () => () => {
      void stopLive("idle");
    },
    [stopLive]
  );

  const busy =
    previewState === "connecting" || previewState === "live" || previewState === "reconnecting";
  const objects = mode === "ai" ? overlay?.objects ?? [] : [];
  const zones = mode === "ai" ? overlay?.zones ?? [] : [];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="select select-sm w-48"
          value={cameraId}
          onChange={(e) => setCameraId(e.target.value)}
          disabled={busy}
        >
          {cameras.length === 0 && <option value="">No cameras reported</option>}
          {cameras.map((c) => (
            <option key={c.id} value={c.id}>
              {c.camera_key}
            </option>
          ))}
        </select>

        <div className="join">
          <button
            type="button"
            onClick={() => setMode("raw")}
            disabled={busy}
            className={`btn join-item btn-sm ${mode === "raw" ? "btn-active" : ""}`}
          >
            Raw
          </button>
          <button
            type="button"
            onClick={() => setMode("ai")}
            disabled={busy}
            className={`btn join-item btn-sm ${mode === "ai" ? "btn-active" : ""}`}
          >
            AI overlay
          </button>
        </div>

        {busy ? (
          <button
            type="button"
            onClick={() => void stopLive("stopped")}
            className="btn btn-sm btn-outline btn-error"
          >
            <Square size={14} /> Stop
          </button>
        ) : (
          <button
            type="button"
            onClick={() =>
              void startLive(cameraId, {
                mode,
                deploymentId: mode === "ai" ? deployment.id : undefined,
              })
            }
            disabled={!cameraId || deployment.status !== "running"}
            className="btn btn-sm btn-primary"
          >
            <Play size={14} /> Start
          </button>
        )}

        <span className={`badge badge-sm ${previewState === "live" ? "badge-success" : "badge-ghost"}`}>
          {previewState}
        </span>
        {mode === "ai" && busy && (
          <span className="badge badge-ghost badge-sm">{objects.length} objects</span>
        )}
      </div>

      {deployment.status !== "running" && (
        <div role="alert" className="alert alert-warning text-sm">
          <span>This deployment is {deployment.status} — start it before monitoring.</span>
        </div>
      )}
      {previewState === "reconnecting" && (
        <div role="alert" className="alert alert-warning text-sm">
          <span className="loading loading-spinner loading-xs" />
          <span>Live preview lost connection to the Edge — attempting to reconnect…</span>
        </div>
      )}
      {previewState === "error" && previewError && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{previewError}</span>
        </div>
      )}

      <div className="grid min-h-80 place-items-center overflow-hidden rounded-box bg-[#05070a]">
        {mediaStream ? (
          <div
            className="relative w-full"
            style={{ maxWidth: `${Math.round(620 * aspect)}px`, aspectRatio: aspect }}
          >
            <video
              ref={videoRef}
              autoPlay
              muted
              playsInline
              onLoadedMetadata={(e) => {
                const v = e.currentTarget;
                if (v.videoWidth && v.videoHeight) setAspect(v.videoWidth / v.videoHeight);
              }}
              className="absolute inset-0 h-full w-full object-fill"
            />
            {mode === "ai" && (
              <svg
                viewBox="0 0 1 1"
                preserveAspectRatio="none"
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                {zones.map((zone) => (
                  <polygon
                    key={zone.id}
                    points={zone.polygon.map((p) => `${p.x},${p.y}`).join(" ")}
                    fill="rgba(109,40,217,0.10)"
                    stroke="#6d28d9"
                    strokeWidth="0.003"
                  />
                ))}
                {objects.map((o) => {
                  const [x, y, w, h] = o.bbox;
                  return (
                    <g key={`${o.track_id}-${o.class_id}`}>
                      <rect
                        x={x}
                        y={y}
                        width={w}
                        height={h}
                        fill="none"
                        stroke="#a3e635"
                        strokeWidth="0.003"
                      />
                      <rect
                        x={x}
                        y={Math.max(0, y - 0.035)}
                        width={Math.min(w, 0.28)}
                        height="0.035"
                        fill="rgba(0,0,0,0.75)"
                      />
                      <text x={x + 0.004} y={Math.max(0.025, y - 0.009)} fill="#fff" fontSize="0.022">
                        {o.class_name} {(o.confidence * 100).toFixed(0)}% #{o.track_id}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        ) : (
          <p className="text-sm text-white/50">Select a camera and start monitoring.</p>
        )}
      </div>
    </div>
  );
}
