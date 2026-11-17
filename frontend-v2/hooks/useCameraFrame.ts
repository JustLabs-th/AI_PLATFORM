"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useCameraLivePreview } from "@/hooks/useCameraLivePreview";

export type CameraFrameMode = "idle" | "grabbing" | "live";

// Last still per camera for this browser session, so reopening a node or
// switching tabs does not open a stream again just to redraw the same frame.
const frameCache = new Map<string, string>();
const GRAB_TIMEOUT_MS = 20_000;
const LIVE_LIMIT_MS = 60_000;

async function grabFrame(stream: MediaStream): Promise<string> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;
  await video.play();
  // Wait for decoded frames rather than the first (possibly blank) paint.
  for (let i = 0; i < 2; i++) {
    await new Promise<void>((resolve) => {
      if ("requestVideoFrameCallback" in video) video.requestVideoFrameCallback(() => resolve());
      else window.setTimeout(resolve, 300);
    });
  }
  if (!video.videoWidth || !video.videoHeight) throw new Error("The camera returned an empty frame.");
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext("2d")?.drawImage(video, 0, 0);
  video.pause();
  video.srcObject = null;
  return canvas.toDataURL("image/jpeg", 0.92);
}

/**
 * A still frame of an Edge camera for drawing zones. The WebRTC preview is
 * opened only long enough to decode one frame and then closed, instead of
 * streaming for as long as the node is open. `startLive()` streams on demand
 * and stops by itself after a minute, keeping the last frame as the still.
 */
export function useCameraFrame(projectKey: string, cameraId: string) {
  const { previewState, previewError, mediaStream, startLive, stopLive } = useCameraLivePreview(projectKey);
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [mode, setMode] = useState<CameraFrameMode>("idle");
  const [error, setError] = useState("");
  const modeRef = useRef<CameraFrameMode>("idle");
  const cameraRef = useRef(cameraId);

  const setModeBoth = useCallback((next: CameraFrameMode) => {
    modeRef.current = next;
    setMode(next);
  }, []);

  const capture = useCallback(() => {
    if (!cameraRef.current || modeRef.current !== "idle") return;
    setError("");
    setModeBoth("grabbing");
    // A still keeps the camera's own resolution; the regular preview is capped at 720p.
    void startLive(cameraRef.current, { mode: "still" });
  }, [setModeBoth, startLive]);

  const startLiveView = useCallback(() => {
    if (!cameraRef.current || modeRef.current !== "idle") return;
    setError("");
    setModeBoth("live");
    void startLive(cameraRef.current);
  }, [setModeBoth, startLive]);

  // Ends live view, keeping its latest frame as the still.
  const stopLiveView = useCallback(async () => {
    if (modeRef.current !== "live") return;
    const camera = cameraRef.current;
    if (mediaStream) {
      try {
        const url = await grabFrame(mediaStream);
        frameCache.set(camera, url);
        if (cameraRef.current === camera) setFrameUrl(url);
      } catch {
        /* keep the previous still */
      }
    }
    setModeBoth("idle");
    await stopLive("stopped");
  }, [mediaStream, setModeBoth, stopLive]);

  // New camera: drop any stream, show its cached still, or grab one once.
  useEffect(() => {
    cameraRef.current = cameraId;
    Promise.resolve().then(() => {
      setModeBoth("idle");
      setError("");
      void stopLive("idle").then(() => {
        if (cameraRef.current !== cameraId) return;
        const cached = cameraId ? frameCache.get(cameraId) ?? null : null;
        setFrameUrl(cached);
        if (cameraId && !cached) capture();
      });
    });
  }, [cameraId, capture, setModeBoth, stopLive]);

  // Grab one frame as soon as the stream delivers, then close it.
  useEffect(() => {
    if (mode !== "grabbing" || !mediaStream) return;
    const camera = cameraRef.current;
    let cancelled = false;
    void grabFrame(mediaStream)
      .then((url) => {
        if (cancelled || cameraRef.current !== camera) return;
        frameCache.set(camera, url);
        setFrameUrl(url);
      })
      .catch((cause) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not read a frame.");
      })
      .finally(() => {
        if (cancelled) return;
        setModeBoth("idle");
        void stopLive("stopped");
      });
    return () => {
      cancelled = true;
    };
  }, [mode, mediaStream, setModeBoth, stopLive]);

  // A failed preview ends the grab or live view with its reason.
  useEffect(() => {
    if (previewState !== "error" || modeRef.current === "idle") return;
    Promise.resolve().then(() => {
      setError(previewError || "Live preview unavailable.");
      setModeBoth("idle");
    });
  }, [previewState, previewError, setModeBoth]);

  // Never leave a grab or a live view running unattended.
  useEffect(() => {
    if (mode === "idle") return;
    const timer = window.setTimeout(
      () => {
        if (modeRef.current === "grabbing") {
          setError("Timed out waiting for a frame from the camera.");
          setModeBoth("idle");
          void stopLive("stopped");
        } else {
          void stopLiveView();
        }
      },
      mode === "grabbing" ? GRAB_TIMEOUT_MS : LIVE_LIMIT_MS
    );
    return () => window.clearTimeout(timer);
  }, [mode, setModeBoth, stopLive, stopLiveView]);

  return {
    frameUrl,
    liveStream: mode === "live" ? mediaStream : null,
    mode,
    error,
    capture,
    startLiveView,
    stopLiveView,
    liveLimitSeconds: LIVE_LIMIT_MS / 1000,
  };
}
