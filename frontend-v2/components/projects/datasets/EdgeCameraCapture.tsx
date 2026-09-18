"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Play, Square } from "lucide-react";
import { listEdgeCameras, type EdgeCameraOption } from "@/lib/edgeCamerasApi";
import { useCameraLivePreview } from "@/hooks/useCameraLivePreview";

interface EdgeCameraCaptureProps {
  projectKey: string;
  onCapture: (file: File) => void;
}

/**
 * Live WebRTC preview of one of the project's Edge cameras, with a
 * "Capture frame" that draws the current video frame to a JPEG `File` and
 * hands it up. The live session is torn down on camera change and unmount
 * (the hook's own cleanup). Nothing uploads from here — the dialog stages
 * the frame and uploads with everything else.
 */
export function EdgeCameraCapture({ projectKey, onCapture }: EdgeCameraCaptureProps) {
  const [cameras, setCameras] = useState<EdgeCameraOption[]>([]);
  const [cameraId, setCameraId] = useState("");
  const [loadError, setLoadError] = useState("");
  const [captureError, setCaptureError] = useState("");
  const videoRef = useRef<HTMLVideoElement>(null);

  const { previewState, previewError, mediaStream, startLive, stopLive } =
    useCameraLivePreview(projectKey);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = mediaStream;
  }, [mediaStream]);

  useEffect(() => {
    let cancelled = false;
    // microtask-deferred so the reset doesn't run synchronously in the
    // effect body (react-hooks/set-state-in-effect) — house pattern.
    Promise.resolve().then(() => {
      if (cancelled) return;
      setLoadError("");
      listEdgeCameras(projectKey)
        .then((next) => {
          if (cancelled) return;
          setCameras(next);
          setCameraId((current) =>
            current && next.some((c) => c.id === current) ? current : next[0]?.id || ""
          );
        })
        .catch((cause) => {
          if (!cancelled)
            setLoadError(cause instanceof Error ? cause.message : "Failed to load Edge cameras.");
        });
    });
    return () => {
      cancelled = true;
    };
  }, [projectKey]);

  // Drop the live session whenever the selected camera changes.
  useEffect(
    () => () => {
      void stopLive("idle");
    },
    [cameraId, stopLive]
  );

  const selectedCamera = cameras.find((c) => c.id === cameraId);
  const cameraOffline = selectedCamera?.status === "no_signal";
  const isLiveBusy =
    previewState === "connecting" || previewState === "live" || previewState === "reconnecting";

  const capture = () => {
    const video = videoRef.current;
    if (!mediaStream || !video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      setCaptureError("Start the live preview and wait for the image before capturing.");
      return;
    }
    setCaptureError("");
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    if (!canvas.width || !canvas.height) {
      setCaptureError("The live frame has no usable dimensions yet.");
      return;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      setCaptureError("Could not create the capture canvas.");
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) {
        setCaptureError("Could not encode the frame.");
        return;
      }
      const name = `${selectedCamera?.camera_key || "camera"}_${Date.now()}.jpg`;
      onCapture(new File([blob], name, { type: "image/jpeg" }));
    }, "image/jpeg", 0.92);
  };

  return (
    <div className="flex flex-col gap-3">
      <select
        className="select select-sm"
        value={cameraId}
        onChange={(e) => setCameraId(e.target.value)}
        disabled={isLiveBusy}
      >
        {cameras.length === 0 && <option value="">No Edge cameras available</option>}
        {cameras.map((c) => (
          <option key={c.id} value={c.id}>
            {c.edgeName} / {c.camera_key}
            {c.status ? ` (${c.status})` : ""}
          </option>
        ))}
      </select>

      {loadError && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{loadError}</span>
        </div>
      )}
      {captureError && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{captureError}</span>
        </div>
      )}
      {previewState === "error" && previewError && (
        <div role="alert" className="alert alert-warning text-sm">
          <span>{previewError}</span>
        </div>
      )}

      <div className="relative flex h-64 items-center justify-center overflow-hidden rounded-box bg-black">
        {previewState === "connecting" && !mediaStream && (
          <span className="loading loading-spinner text-primary-content" />
        )}
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className="h-full w-full object-contain"
          hidden={!mediaStream}
        />
        {!mediaStream && previewState !== "connecting" && (
          <p className="px-4 text-center text-sm text-base-content/50">
            {previewState === "stopped"
              ? "Live preview stopped"
              : previewState === "error"
                ? "Live preview unavailable"
                : "Select a camera and start the preview"}
          </p>
        )}
        {previewState === "reconnecting" && (
          <span className="absolute top-2 right-2 flex items-center gap-1 rounded-field bg-black/60 px-2 py-1 text-xs text-white">
            <span className="loading loading-spinner loading-xs" /> Reconnecting…
          </span>
        )}
      </div>

      <div className="flex gap-2">
        {isLiveBusy ? (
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
            onClick={() => void startLive(cameraId)}
            disabled={!cameraId || cameraOffline}
            className="btn btn-sm btn-outline"
          >
            <Play size={14} /> Start live
          </button>
        )}
        <button
          type="button"
          onClick={capture}
          disabled={!mediaStream}
          className="btn btn-sm btn-primary"
        >
          <Camera size={14} /> Capture frame
        </button>
      </div>
    </div>
  );
}
