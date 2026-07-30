# ADR 005: Separate camera preview from dataset capture

- Status: Accepted
- Date: 2026-07-30

## Context

Users need low-latency preview to choose a moment, while training data requires the camera's full
resolution. Browsers cannot consume RTSP and must never receive stored camera credentials.

## Decision

Edge Agent owns registered-camera RTSP access. Dataset capture remains an asynchronous,
full-resolution one-shot request. Live preview is a separate bounded session and may use reduced
resolution/frame rate through an authenticated backend relay. Backend-direct RTSP is separately
allowlisted.

## Consequences

Stopping a preview must terminate FFmpeg promptly. Preview frames are ephemeral and are not dataset
images until an explicit capture succeeds. A future WebRTC/TURN transport may replace the relay
without changing authorization/session semantics.
