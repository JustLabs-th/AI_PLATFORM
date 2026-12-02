"use client";

/**
 * Browser side of the Edge-camera WebRTC live preview, ported from
 * `frontend/app/hooks/useCameraLivePreview.ts` (AI-overlay handling removed —
 * the dataset capture tab only needs the raw video track).
 *
 * Flow: POST a live session, then long-poll `/signals` for the Edge's SDP
 * offer, answer it, trickle ICE both ways, and hand back the `MediaStream`
 * from `ontrack`. `stopLive` tears the session down (and runs on unmount).
 *
 * v2-only robustness fix (2026-09-17): v1 applies every incoming "offer"
 * signal to `setRemoteDescription` unconditionally. If the Edge ever sends a
 * renegotiation offer whose SDP m-line order no longer matches what was
 * already negotiated, the browser throws `InvalidAccessError` synchronously
 * out of that call, which was an uncaught rejection inside the polling loop —
 * a silently frozen video element with the real error visible only in
 * devtools. This was observed live and is a pre-existing bug in v1 too, but
 * v1 is production and out of scope here, so the fix below is v2-only: only
 * apply an offer while `signalingState === "stable"` (the only state a fresh
 * offer is valid in), and wrap the offer/answer negotiation in its own
 * try/catch so any failure — the guard tripping, or `InvalidAccessError`
 * itself — tears the session down via `cleanupSession("error")` (the same
 * recovery path `onconnectionstatechange`'s "failed" branch already uses)
 * with a clear `previewError` instead of crashing the poll loop.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  cameraCaptureApi,
  CameraCaptureApiError,
  type LiveOverlayMetadata,
  type LivePreviewOptions,
  type LiveSessionStatus,
} from "@/lib/cameraCaptureApi";
import { parseOverlayMessage } from "@/lib/liveOverlay";

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export type CameraLivePreviewState =
  | "idle"
  | "connecting"
  | "live"
  | "reconnecting"
  | "stopped"
  | "error";

export function useCameraLivePreview(projectKey: string) {
  const [previewState, setPreviewState] = useState<CameraLivePreviewState>("idle");
  const [previewError, setPreviewError] = useState("");
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [overlay, setOverlay] = useState<LiveOverlayMetadata | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const stopPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const startGenerationRef = useRef(0);
  const activeRef = useRef(false);

  const closePeer = useCallback(() => {
    const peer = peerRef.current;
    peerRef.current = null;
    if (peer) peer.close();
    setMediaStream((stream) => {
      stream?.getTracks().forEach((track) => track.stop());
      return null;
    });
    setOverlay(null);
  }, []);

  const cleanupSession = useCallback(
    async (next: CameraLivePreviewState) => {
      abortRef.current?.abort();
      abortRef.current = null;
      activeRef.current = false;
      closePeer();
      const id = sessionIdRef.current;
      sessionIdRef.current = null;
      if (id) {
        stopPromiseRef.current = stopPromiseRef.current
          .then(() => cameraCaptureApi.stopLiveSession(projectKey, id))
          .catch(() => {
            /* server-side session expiry is the final cleanup backstop */
          });
      }
      setPreviewState(next);
      await stopPromiseRef.current;
    },
    [closePeer, projectKey]
  );

  const stopLive = useCallback(
    async (next: CameraLivePreviewState) => {
      startGenerationRef.current += 1;
      await cleanupSession(next);
    },
    [cleanupSession]
  );

  useEffect(
    () => () => {
      void stopLive("idle");
    },
    [stopLive]
  );

  const runWebRTC = useCallback(
    async (sessionId: string, controller: AbortController) => {
      const peer = new RTCPeerConnection({ bundlePolicy: "max-bundle" });
      peerRef.current = peer;
      const pendingICE: (RTCIceCandidateInit | null)[] = [];
      let remoteDescriptionReady = false;
      let after = 0;
      // AI preview: the Edge sends overlay metadata on an "overlay" data channel of this same
      // connection. Once that delivers, overlays relayed through the backend are ignored.
      let overlayOnChannel = false;
      peer.ondatachannel = (event) => {
        if (event.channel.label !== "overlay") return;
        event.channel.onmessage = (message) => {
          const metadata = parseOverlayMessage(message.data);
          if (!metadata || peerRef.current !== peer) return;
          overlayOnChannel = true;
          setOverlay(metadata);
        };
      };

      peer.ontrack = (event) => {
        if (controller.signal.aborted || peerRef.current !== peer || event.track.kind !== "video") return;
        const stream = new MediaStream([event.track]);
        setMediaStream(stream);
        setPreviewState("live");
      };
      peer.onicecandidate = (event) => {
        const candidate = event.candidate;
        void cameraCaptureApi
          .postLiveSignal(projectKey, sessionId, {
            kind: "ice",
            candidate: candidate?.candidate ?? "",
            mline: candidate?.sdpMLineIndex ?? 0,
          })
          .catch(() => {
            if (!controller.signal.aborted) setPreviewState("reconnecting");
          });
      };
      peer.onconnectionstatechange = () => {
        if (controller.signal.aborted) return;
        if (peer.connectionState === "connected") setPreviewState("live");
        if (peer.connectionState === "disconnected") setPreviewState("reconnecting");
        if (peer.connectionState === "failed") {
          console.error("[live-preview] RTCPeerConnection state = failed (ICE could not connect)");
          setPreviewError(
            "WebRTC connection failed — the browser and the Edge could not establish a media path (ICE)."
          );
          setPreviewState("error");
          void cleanupSession("error");
        }
      };

      while (!controller.signal.aborted) {
        const result = await cameraCaptureApi.getLiveSignals(
          projectKey,
          sessionId,
          after,
          controller.signal
        );
        const terminal: LiveSessionStatus[] = ["stopped", "failed", "expired"];
        if (terminal.includes(result.status)) {
          if (result.status !== "stopped") {
            const state = await cameraCaptureApi
              .getLiveSession(projectKey, sessionId)
              .catch(() => null);
            setPreviewError(
              state?.error_message || state?.error_code || `Live preview ${result.status}.`
            );
            setPreviewState("error");
          } else {
            setPreviewState("stopped");
          }
          return;
        }
        for (const signal of result.signals ?? []) {
          after = Math.max(after, signal.sequence ?? after);
          if (signal.kind === "offer" && signal.sdp) {
            // A fresh offer is only valid to apply while the connection is
            // "stable". A renegotiation offer arriving in any other state
            // (e.g. "have-local-offer" glare, or a leftover state from a
            // prior offer) means our m-line layout may no longer match the
            // Edge's — applying it in place is what throws
            // InvalidAccessError below. Treat that desync as unrecoverable
            // for this connection rather than risk a corrupt negotiation.
            if (peer.signalingState !== "stable") {
              console.error(
                `[live-preview] renegotiation offer while signalingState="${peer.signalingState}" — discarding this connection`
              );
              setPreviewError(
                "Live preview lost sync with the Edge stream and needs to reconnect."
              );
              setPreviewState("error");
              void cleanupSession("error");
              return;
            }
            console.debug("[live-preview] received SDP offer from Edge, answering");
            try {
              await peer.setRemoteDescription({ type: "offer", sdp: signal.sdp });
              remoteDescriptionReady = true;
              for (const candidate of pendingICE.splice(0)) {
                await peer.addIceCandidate(candidate).catch((cause: unknown) => {
                  console.warn("[live-preview] ignored remote ICE candidate", candidate, cause);
                });
              }
              const answer = await peer.createAnswer();
              await peer.setLocalDescription(answer);
              await cameraCaptureApi.postLiveSignal(projectKey, sessionId, {
                kind: "answer",
                sdp: answer.sdp,
              });
            } catch (cause) {
              // e.g. InvalidAccessError from a m-line mismatch the guard
              // above didn't catch, or any other negotiation failure —
              // surface it instead of an uncaught rejection in the poll loop.
              console.error("[live-preview] failed to apply SDP offer/answer", cause);
              setPreviewError(
                cause instanceof Error
                  ? `Live preview negotiation failed — ${cause.message}`
                  : "Live preview negotiation failed."
              );
              setPreviewState("error");
              void cleanupSession("error");
              return;
            }
          } else if (signal.kind === "ice") {
            const candidate: RTCIceCandidateInit | null = signal.candidate
              ? { candidate: signal.candidate, sdpMLineIndex: signal.mline ?? 0 }
              : null;
            if (!remoteDescriptionReady) {
              pendingICE.push(candidate);
              continue;
            }
            // One unusable remote candidate (e.g. an interface the browser
            // cannot parse) must not end the session: the remaining
            // candidates can still form a pair, and ICE itself reports a
            // real failure through onconnectionstatechange.
            await peer.addIceCandidate(candidate).catch((cause: unknown) => {
              console.warn("[live-preview] ignored remote ICE candidate", candidate, cause);
            });
          } else if (signal.kind === "overlay" && signal.metadata && !overlayOnChannel) {
            setOverlay(signal.metadata);
          }
        }
      }
    },
    [cleanupSession, projectKey]
  );

  const startLive = useCallback(
    async (cameraId: string, options: LivePreviewOptions = {}) => {
      if (!cameraId || activeRef.current) return;
      const generation = ++startGenerationRef.current;
      await cleanupSession("idle");
      if (generation !== startGenerationRef.current) return;
      setPreviewState("connecting");
      setPreviewError("");
      activeRef.current = true;
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        let session: Awaited<ReturnType<typeof cameraCaptureApi.createLiveSession>>;
        for (let attempt = 0; ; attempt += 1) {
          try {
            session = await cameraCaptureApi.createLiveSession(projectKey, cameraId, options);
            break;
          } catch (cause) {
            const closingPrevious = cause instanceof CameraCaptureApiError && cause.status === 409;
            if (!closingPrevious || attempt >= 2 || controller.signal.aborted) throw cause;
            await wait(250 * 2 ** attempt);
          }
        }
        if (controller.signal.aborted) return;
        sessionIdRef.current = session.id;
        await runWebRTC(session.id, controller);
      } catch (cause) {
        if (controller.signal.aborted) return;
        // Surface *where* it broke: a CameraCaptureApiError means the
        // backend rejected a call (auth, camera not found, Edge offline,
        // live-preview disabled) and carries a status; anything else is a
        // browser-side WebRTC/negotiation failure. Full object to the console.
        console.error("[live-preview] startLive failed", cause);
        const detail =
          cause instanceof CameraCaptureApiError
            ? `${cause.message} (HTTP ${cause.status})`
            : cause instanceof Error
              ? `${cause.name}: ${cause.message}`
              : String(cause);
        setPreviewState("error");
        setPreviewError(`Live preview failed — ${detail}`);
        await cleanupSession("error");
      }
    },
    [projectKey, runWebRTC, cleanupSession]
  );

  return { previewState, previewError, mediaStream, overlay, startLive, stopLive };
}
