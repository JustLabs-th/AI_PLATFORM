"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { grabFrame } from "@/lib/grabFrame";
import { useCameraLivePreview } from "@/hooks/useCameraLivePreview";

export type CameraFrameMode = "idle" | "grabbing" | "live";

// Last still per camera for this browser session, so reopening a node or
// switching tabs does not open a stream again just to redraw the same frame.
const frameCache = new Map<string, string>();
const GRAB_TIMEOUT_MS = 20_000;
// The full-resolution ("still") grab gets a shorter deadline: if the camera's own-size stream does not
// deliver a frame in time, the grab is retried once on the standard 720p preview.
const STILL_GRAB_TIMEOUT_MS = 10_000;
const LIVE_LIMIT_MS = 60_000;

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
  // Which preview the current grab uses; "still" falls back to "raw" once.
  const grabKindRef = useRef<"still" | "raw">("still");

  const setModeBoth = useCallback((next: CameraFrameMode) => {
    modeRef.current = next;
    setMode(next);
  }, []);

  const capture = useCallback(() => {
    if (!cameraRef.current || modeRef.current !== "idle") return;
    setError("");
    setModeBoth("grabbing");
    // A still keeps the camera's own resolution; the regular preview is capped at 720p.
    grabKindRef.current = "still";
    void startLive(cameraRef.current, { mode: "still" });
  }, [setModeBoth, startLive]);

  // The full-resolution grab failed or timed out: try once more on the standard preview.
  const [grabAttempt, setGrabAttempt] = useState(0);
  const retryGrabAsRaw = useCallback(async () => {
    if (grabKindRef.current === "raw") return;
    const camera = cameraRef.current;
    grabKindRef.current = "raw";
    setGrabAttempt((n) => n + 1); // re-arms the deadline below with the raw preview's own
    await stopLive("stopped");
    if (cameraRef.current !== camera || modeRef.current !== "grabbing") return;
    void startLive(camera, { mode: "raw" });
  }, [startLive, stopLive]);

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
    const controller = new AbortController();
    void grabFrame(mediaStream, controller.signal)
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
      controller.abort();
    };
  }, [mode, mediaStream, setModeBoth, stopLive]);

  // A failed preview ends the grab or live view with its reason.
  useEffect(() => {
    if (previewState !== "error" || modeRef.current === "idle") return;
    if (modeRef.current === "grabbing" && grabKindRef.current === "still") {
      void retryGrabAsRaw();
      return;
    }
    Promise.resolve().then(() => {
      setError(previewError || "Live preview unavailable.");
      setModeBoth("idle");
    });
  }, [previewState, previewError, setModeBoth, retryGrabAsRaw]);

  // Never leave a grab or a live view running unattended.
  useEffect(() => {
    if (mode === "idle") return;
    const timer = window.setTimeout(
      () => {
        if (modeRef.current === "grabbing" && grabKindRef.current === "still") {
          void retryGrabAsRaw();
        } else if (modeRef.current === "grabbing") {
          setError("Timed out waiting for a frame from the camera.");
          setModeBoth("idle");
          void stopLive("stopped");
        } else {
          void stopLiveView();
        }
      },
      mode === "grabbing" ? (grabKindRef.current === "still" ? STILL_GRAB_TIMEOUT_MS : GRAB_TIMEOUT_MS) : LIVE_LIMIT_MS
    );
    return () => window.clearTimeout(timer);
  }, [mode, grabAttempt, setModeBoth, stopLive, stopLiveView, retryGrabAsRaw]);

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
