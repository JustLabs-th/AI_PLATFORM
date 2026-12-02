"use client";

import { useEffect, useRef, useState } from "react";
import { Play, Square } from "lucide-react";
import { useCameraLivePreview } from "@/hooks/useCameraLivePreview";
import type { EdgeCameraStatus } from "@/lib/projectEdgesApi";
import type { WorkflowDeployment } from "@/lib/deploymentsApi";
import { overlayIsEmpty, shouldHoldOverlay } from "@/lib/liveOverlay";
import { parsePoseOverlayPeople } from "@/lib/poseSkeleton";
import { DetectionOverlay } from "./DetectionOverlay";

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
  const [pickedCameraId, setCameraId] = useState("");
  // The camera list arrives after the first render, so the choice is derived: the picked camera if
  // it is still reported, otherwise the first one. (A stored initial value stayed "" and left Start
  // disabled until the operator switched cameras by hand.)
  const cameraId = cameras.some((c) => c.id === pickedCameraId) ? pickedCameraId : (cameras[0]?.id ?? "");
  const [mode, setMode] = useState<Mode>("ai");
  const [videoSize, setVideoSize] = useState({ width: 1280, height: 720 });
  const aspect = videoSize.width / videoSize.height;

  const { previewState, previewError, mediaStream, overlay, startLive, stopLive } =
    useCameraLivePreview(projectKey);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = mediaStream;
  }, [mediaStream]);

  // The overlay is clocked by presented video frames: it changes only when a new frame is
  // shown, so when the video stalls (lost packets) the skeleton and boxes stall with it
  // instead of moving over a frozen picture. Browsers without requestVideoFrameCallback
  // show the latest overlay directly.
  const latestOverlayRef = useRef(overlay);
  useEffect(() => {
    latestOverlayRef.current = overlay;
  }, [overlay]);
  const [frameOverlay, setFrameOverlay] = useState<typeof overlay>(null);
  const [frameClocked, setFrameClocked] = useState(false);
  const lastNonEmptyAtRef = useRef(0);
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !mediaStream || !("requestVideoFrameCallback" in video)) return;
    let cancelled = false;
    let handle = 0;
    const onFrame = () => {
      if (cancelled) return;
      setFrameClocked(true);
      const next = latestOverlayRef.current;
      const now = performance.now();
      if (!overlayIsEmpty(next)) lastNonEmptyAtRef.current = now;
      // Frames skipped by "every N frames" arrive empty: keep the last result on screen briefly.
      if (!shouldHoldOverlay(next, now - lastNonEmptyAtRef.current)) setFrameOverlay(next);
      handle = video.requestVideoFrameCallback(onFrame);
    };
    handle = video.requestVideoFrameCallback(onFrame);
    return () => {
      cancelled = true;
      video.cancelVideoFrameCallback(handle);
    };
  }, [mediaStream]);
  const shownOverlay = frameClocked && mediaStream ? frameOverlay : overlay;

  useEffect(
    () => () => {
      void stopLive("idle");
    },
    [stopLive]
  );

  const busy =
    previewState === "connecting" || previewState === "live" || previewState === "reconnecting";
  const objects = mode === "ai" ? shownOverlay?.objects ?? [] : [];
  const zones = mode === "ai" ? shownOverlay?.zones ?? [] : [];
  const people = mode === "ai" ? parsePoseOverlayPeople(shownOverlay?.people) : [];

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
                if (v.videoWidth && v.videoHeight) setVideoSize({ width: v.videoWidth, height: v.videoHeight });
              }}
              className="absolute inset-0 h-full w-full object-fill"
            />
            {mode === "ai" && (
              <DetectionOverlay
                objects={objects}
                people={people}
                zones={zones}
                width={videoSize.width}
                height={videoSize.height}
              />
            )}
          </div>
        ) : (
          <p className="text-sm text-white/50">Select a camera and start monitoring.</p>
        )}
      </div>
    </div>
  );
}
