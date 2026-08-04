'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { cameraCaptureApi, CameraCaptureApiError, type LiveSessionStatus } from '@/lib/cameraCaptureApi';

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

// plan.md §7.1: connecting -> live, with reconnecting shown on a transient
// poll failure after at least one frame has already been displayed.
// stopped/error are both terminal until Start Live is pressed again.
export type CameraLivePreviewState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'stopped' | 'error';

// Shared Edge-camera Live Preview session/poll lifecycle — originally
// inline in EdgeCameraCapture.tsx; extracted so any UI needing a live camera
// frame (dataset capture, Workflow Camera-tool ROI drawing) can reuse the
// same session-create/poll/cleanup logic instead of re-implementing it.
export function useCameraLivePreview(projectKey: string) {
  const [previewState, setPreviewState] = useState<CameraLivePreviewState>('idle');
  const [previewError, setPreviewError] = useState('');
  const [frameUrl, setFrameUrl] = useState('');
  const abortRef = useRef<AbortController | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const stopPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const startGenerationRef = useRef(0);

  // Revoke the current preview object URL and abort any in-flight frame
  // fetch — called on Stop, camera change, and unmount so we never leak a
  // blob: URL or leave a long-poll connection open past the caller's
  // lifetime.
  const cleanupSession = useCallback(async (next: CameraLivePreviewState) => {
    abortRef.current?.abort();
    abortRef.current = null;
    const id = sessionIdRef.current;
    sessionIdRef.current = null;
    if (id) {
      // Serialize session teardown. The Edge allows one live session at a
      // time, so a replacement POST must not race the previous DELETE.
      stopPromiseRef.current = stopPromiseRef.current
        .then(() => cameraCaptureApi.stopLiveSession(projectKey, id))
        .catch(() => { /* best-effort: expiry remains the server fallback */ });
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setFrameUrl('');
    setPreviewState(next);
    await stopPromiseRef.current;
  }, [projectKey]);

  const stopLive = useCallback(async (next: CameraLivePreviewState) => {
    startGenerationRef.current += 1;
    await cleanupSession(next);
  }, [cleanupSession]);

  useEffect(() => () => { void stopLive('idle'); }, [stopLive]);

  const pollFrames = useCallback(async (sessionId: string, controller: AbortController) => {
    let afterSeq = 0;
    let hasShownFrame = false;
    while (!controller.signal.aborted) {
      let result;
      try {
        result = await cameraCaptureApi.getLiveFrame(projectKey, sessionId, afterSeq, controller.signal);
      } catch {
        if (controller.signal.aborted) return;
        setPreviewState(hasShownFrame ? 'reconnecting' : 'connecting');
        await wait(1500);
        continue;
      }
      if (controller.signal.aborted) return;

      if (result.kind === 'frame') {
        afterSeq = result.sequence;
        hasShownFrame = true;
        const url = URL.createObjectURL(result.blob);
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = url;
        setFrameUrl(url);
        setPreviewState('live');
        continue;
      }

      const terminal: LiveSessionStatus[] = ['stopped', 'failed', 'expired'];
      if (result.sessionStatus && terminal.includes(result.sessionStatus)) {
        sessionIdRef.current = null;
        if (result.sessionStatus === 'stopped') {
          setPreviewState('stopped');
        } else {
          try {
            const state = await cameraCaptureApi.getLiveSession(projectKey, sessionId);
            setPreviewError(state.error_message || state.error_code || `Live preview ${state.status}.`);
          } catch {
            setPreviewError('Live preview ended unexpectedly.');
          }
          setPreviewState('error');
        }
        return;
      }
      // Still pending/active with no new frame yet — the server already
      // blocked ~15s for us, so loop again immediately.
    }
  }, [projectKey]);

  const startLive = useCallback(async (cameraId: string) => {
    if (!cameraId || previewState === 'connecting' || previewState === 'live') return;
    const generation = ++startGenerationRef.current;
    await cleanupSession('idle');
    if (generation !== startGenerationRef.current) return;
    setPreviewState('connecting');
    setPreviewError('');
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      let session: Awaited<ReturnType<typeof cameraCaptureApi.createLiveSession>>;
      for (let attempt = 0; ; attempt += 1) {
        try {
          session = await cameraCaptureApi.createLiveSession(projectKey, cameraId);
          break;
        } catch (cause) {
          const closingPreviousSession = cause instanceof CameraCaptureApiError && cause.status === 409;
          if (!closingPreviousSession || attempt >= 2 || controller.signal.aborted) throw cause;
          await wait(250 * (2 ** attempt));
        }
      }
      if (controller.signal.aborted) return;
      sessionIdRef.current = session.id;
      await pollFrames(session.id, controller);
    } catch (cause) {
      if (controller.signal.aborted) return;
      setPreviewState('error');
      setPreviewError(cause instanceof CameraCaptureApiError ? cause.message : 'Failed to start live preview.');
    }
    // previewState is intentionally not a dependency — startLive reads it
    // only to bail out of a redundant call, and including it would tear
    // down/recreate this callback (and any effect keyed on it) every frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey, pollFrames, cleanupSession]);

  return { previewState, previewError, frameUrl, startLive, stopLive };
}
