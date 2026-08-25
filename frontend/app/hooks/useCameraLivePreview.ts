'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { cameraCaptureApi, CameraCaptureApiError, type LiveOverlayMetadata, type LivePreviewOptions, type LiveSessionStatus } from '@/lib/cameraCaptureApi';

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export type CameraLivePreviewState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'stopped' | 'error';

export function useCameraLivePreview(projectKey: string) {
  const [previewState, setPreviewState] = useState<CameraLivePreviewState>('idle');
  const [previewError, setPreviewError] = useState('');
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

  const cleanupSession = useCallback(async (next: CameraLivePreviewState) => {
    abortRef.current?.abort();
    abortRef.current = null;
    activeRef.current = false;
    closePeer();
    const id = sessionIdRef.current;
    sessionIdRef.current = null;
    if (id) {
      stopPromiseRef.current = stopPromiseRef.current
        .then(() => cameraCaptureApi.stopLiveSession(projectKey, id))
        .catch(() => { /* server expiry remains the final cleanup backstop */ });
    }
    setPreviewState(next);
    await stopPromiseRef.current;
  }, [closePeer, projectKey]);

  const stopLive = useCallback(async (next: CameraLivePreviewState) => {
    startGenerationRef.current += 1;
    await cleanupSession(next);
  }, [cleanupSession]);

  useEffect(() => () => { void stopLive('idle'); }, [stopLive]);

  const runWebRTC = useCallback(async (sessionId: string, controller: AbortController) => {
    const peer = new RTCPeerConnection({ bundlePolicy: 'max-bundle' });
    peerRef.current = peer;
    const pendingICE: (RTCIceCandidateInit | null)[] = [];
    let remoteDescriptionReady = false;
    let after = 0;

    peer.ontrack = (event) => {
      const stream = event.streams[0] ?? new MediaStream([event.track]);
      setMediaStream(stream);
      setPreviewState('live');
    };
    peer.onicecandidate = (event) => {
      const candidate = event.candidate;
      void cameraCaptureApi.postLiveSignal(projectKey, sessionId, {
        kind: 'ice', candidate: candidate?.candidate ?? '', mline: candidate?.sdpMLineIndex ?? 0,
      }).catch(() => { if (!controller.signal.aborted) setPreviewState('reconnecting'); });
    };
    peer.onconnectionstatechange = () => {
      if (controller.signal.aborted) return;
      if (peer.connectionState === 'connected') setPreviewState('live');
      if (peer.connectionState === 'disconnected') setPreviewState('reconnecting');
      if (peer.connectionState === 'failed') {
        setPreviewError('WebRTC connection failed.');
        setPreviewState('error');
        void cleanupSession('error');
      }
    };

    while (!controller.signal.aborted) {
      const result = await cameraCaptureApi.getLiveSignals(projectKey, sessionId, after, controller.signal);
      const terminal: LiveSessionStatus[] = ['stopped', 'failed', 'expired'];
      if (terminal.includes(result.status)) {
        if (result.status !== 'stopped') {
          const state = await cameraCaptureApi.getLiveSession(projectKey, sessionId).catch(() => null);
          setPreviewError(state?.error_message || state?.error_code || `Live preview ${result.status}.`);
          setPreviewState('error');
        } else {
          setPreviewState('stopped');
        }
        return;
      }
      for (const signal of result.signals ?? []) {
        after = Math.max(after, signal.sequence ?? after);
        if (signal.kind === 'offer' && signal.sdp) {
          await peer.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
          remoteDescriptionReady = true;
          for (const candidate of pendingICE.splice(0)) await peer.addIceCandidate(candidate);
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          await cameraCaptureApi.postLiveSignal(projectKey, sessionId, { kind: 'answer', sdp: answer.sdp });
        } else if (signal.kind === 'ice') {
          const candidate: RTCIceCandidateInit | null = signal.candidate
            ? { candidate: signal.candidate, sdpMLineIndex: signal.mline ?? 0 }
            : null;
          if (remoteDescriptionReady) await peer.addIceCandidate(candidate);
          else pendingICE.push(candidate);
		} else if (signal.kind === 'overlay' && signal.metadata) {
		  setOverlay(signal.metadata);
        }
      }
    }
  }, [cleanupSession, projectKey]);

  const startLive = useCallback(async (cameraId: string, options: LivePreviewOptions = {}) => {
    if (!cameraId || activeRef.current) return;
    const generation = ++startGenerationRef.current;
    await cleanupSession('idle');
    if (generation !== startGenerationRef.current) return;
    setPreviewState('connecting');
    setPreviewError('');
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
          await wait(250 * (2 ** attempt));
        }
      }
      if (controller.signal.aborted) return;
      sessionIdRef.current = session.id;
      await runWebRTC(session.id, controller);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setPreviewState('error');
      setPreviewError(cause instanceof CameraCaptureApiError ? cause.message : 'Failed to start WebRTC preview.');
      await cleanupSession('error');
    }
  }, [projectKey, runWebRTC, cleanupSession]);

  return { previewState, previewError, mediaStream, overlay, startLive, stopLive };
}
