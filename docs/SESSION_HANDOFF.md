# Session Handoff

## Project

TIANYAN Industrial Vision & Edge AI Platform, by piepie, is an internal industrial-vision platform with
a Next.js UI, Go control plane, Python GPU Worker, and Go/C++ Jetson Edge runtime. It manages the path
from datasets and models through Workflows, Edge deployment, live DeepStream monitoring, Events,
evidence, and dashboards while keeping camera media on the Edge.

## Current State

The context review started from a clean checkout at `3ff8f6f`
(`Merge branch 'feat/workflow-sessions-phase8'`). Central Edge Registry,
Worker Monitor, Project Members, disk guarding, native GigE configuration/preview/shared inference,
and several Workflow/runtime fixes are present. A real GigE feed has been observed with non-zero
DeepStream detections and bounding boxes in Live AI Monitor, but release metadata and long-run
stability are not yet settled.

## What Was Done In The Previous Session

- Connected GigE/MVS acquisition to the native single-ingest/DeepStream path and restored WebRTC live
  overlay delivery.
- Fixed missing YOLO `1/255` preprocessing scale, which removed confidence saturation/large false-
  positive floods in the observed run.
- Made tracking opt-in, added MVS reopen/backoff diagnostics, prevented missing-still evidence flood,
  and routed `preview_overlay` messages through the Go agent.
- Built native runtime/parser targets on the Jetson and observed live video, zone, boxes, and object
  counts in the server Live AI Monitor.
- Added source-of-truth project documentation and ADRs for central Edge ownership and native camera
  ownership.

## Current Work

- Training recovery: the Worker Dockerfile copies the pinned base image's `yolo26n.pt` into the
  training model directory. Worker tests, image build, and offline YOLO model loading pass. The
  immutable `1.10.17-yolo26n-bundled` image is deployed; production heartbeat discovery reports
  `yolo26n.pt` and the checkpoint hash matches the build. A real GPU training job remains to be run.
- The cross-component changes are committed; source/manifest versions still disagree and deployed
  binary identity remains unverified.
- GigE stability after the recent fixes has not passed a recorded 30–60 minute soak.
- Overlay labels/keys need correction when tracking is disabled.
- GigE exact-frame evidence and branch self-recovery remain incomplete.
- Critical QC source fixes are implemented and locally verified. AI Service is deployed as
  `1.10.9-critical-qc`; Worker now runs `1.10.17-yolo26n-bundled`. JWT, service-token, and S3 credentials were rotated; Worker TLS trust,
  registration, and heartbeat pass; anonymous MinIO access returns 403; and a signed package fetch
  returns 200. The trusted HTTPS object gateway and database credential rotation are now complete;
  SEC-01 through SEC-03 are operationally closed.
- The gateway config in the repository is now synchronized with production. A stale repo version
  briefly caused root/frontend requests to loop through `/index.html`; production was rolled back,
  rebuilt from the known-good config with only the signed-object route added, and verified with root
  and project-page 200 responses plus signed 200 and anonymous 403 object checks.
- SEC-04 is implemented in source: `/v1/auth/` has bounded per-IP throttling, login has normalized
  per-employee throttling and persistent progressive lockout, and setup/create/reset enforce a
  12-character minimum in the use case. Migration 034 and the compatible AI Service image are deployed.
- SEC-05 is implemented in source: job/deployment WebSockets obtain a random 30-second, path-bound,
  single-use ticket through authenticated `POST /v1/auth/stream-ticket`; query-string JWT support is removed.
  The compatible frontend is deployed. Both use immutable tag `1.10.10-auth-hardening` and are healthy.
- SEC-06 is implemented and locally verified: HTTP CORS and both WebSocket upgraders share an
  explicit `BROWSER_ALLOWED_ORIGINS` policy; unknown origins return 403 and cookie JWT auth is gone.
  Production runs immutable `1.10.11-origin-policy`; allowed/disallowed/no-Origin checks and
  Worker/Edge traffic pass.
- SEC-07 is implemented and locally verified: only exact registered Worker job callback POST paths
  bypass JWT for their handler-level service-token checks. Production rollout is complete.
- SEC-10 was not publicly reachable in current code because global JWT middleware already protects
  it; explicit Huma `requireAuth` and a regression test were added. Production runs both changes in
  immutable `1.10.12-front-door` and smoke checks pass.
- SEC-08 is implemented and locally verified: all multipart handlers enforce endpoint-specific
  request caps, parser memory is bounded at 8 MB with temporary-file cleanup, and model/video
  uploads stream to MinIO. The 2 GB ZIP/video contract remains available. Production AI Service
  and frontend run immutable `1.10.13-upload-limits`; health/gateway checks pass and an oversized
  authenticated internal image upload returns 413.
- OPS-02 is implemented and locally integration-tested: the immutable AI Service image includes a
  migration runner and SQL files; `schema_migrations` keys by full filename with SHA-256, per-file
  transactions use an advisory lock, CI uses the runner, and a guarded baseline supports the
  verified existing production schema. Production inspection found migration 030's definition
  column missing; forward migration 035 repairs it after baselining through 034. The one-time
  production baseline and rollout are complete. The ledger contains 37 entries, a normal rerun is
  idempotent, and AI Service `1.10.14-migration-runner` plus the gateway are healthy.
- HARD-04 is remediated in source: deployment reads per-component versions from the manifest,
  injects AI Service/Edge Go versions and Worker/frontend build versions, and CI verifies the
  wiring plus frontend package metadata. Manifest-version AI/frontend images Docker builds, Edge ARM64
  build, and deployment dry-run pass. New release artifact hashes remain pending.
- HARD-01 is remediated in source. The separate legacy training service has no implementation or
  production gateway route; its hardcoded unauthenticated frontend client was removed. Store Model
  now redirects to Project selection, while supported project-scoped training and auto-label flows
  remain on authenticated AI Service APIs. Production frontend `1.10.15-hard01` is healthy; Project
  returns 200 and Store Model redirects to Project selection through the HTTPS gateway.

## Recommended Next Task

Run a small GPU `train_detect` job and confirm it starts epochs without trying to download a
checkpoint; the Worker runs `1.10.17-yolo26n-bundled` and heartbeat reports `yolo26n.pt`. Legacy
frontend audit items remain paused while frontend-v2 is in progress. HARD-04 source remediation is
complete, while release artifact hashes and the separate GigE hardware soak remain.

Run a controlled GigE soak on the target Jetson with a known deployment, Live AI Monitor alternately
enabled/disabled, and timestamped system/native logs. First establish whether the prior GPU crash is
gone. If stable, fix the frontend detection-key/label overlap and then package a version-consistent
release candidate. Do not tune OCR thresholds or add features while runtime stability is unknown.

### Context review and execution prerequisites (2026-09-09)

Source inspection confirms that GigE shared ingest, native WebRTC preview dispatch, overlay relay,
and both YOLO `1/255` configuration settings already exist. No replacement implementation is needed.
`LiveAIMonitor.tsx` still keys boxes by track/class alone, so the overlay follow-up remains relevant.

The hardware run has not started. Obtain the target SSH host/user, known deployment identifier,
and Live AI Monitor URL/access from the operator; historical host references do not establish the
current target. Do not put passwords or tokens in the handoff. Do not build/install over running
binaries or restart services as a soak prerequisite without explicit authorization.

Use the existing `edge-agent/tools/soak_24h.sh` for service/resource samples with
`DURATION_SEC=3600` and `INTERVAL_SEC=10`, plus the following observations:

1. Record UTC start time, deployed agent/native/parser SHA-256 hashes, JetPack/DeepStream/MVS
   versions, and the deployment/model identity. Record current tracker, input-size, confidence,
   camera ROI, and frame-rate settings without changing them or retaining credentials.
2. Confirm active GigE acquisition and advancing inference before starting the timed run. Record
   baseline service and native process identities/restart counts, camera/branch/model counters,
   memory, GPU/temperature telemetry, disk use, and spool counts.
3. Alternate Live AI Monitor off/on in six ten-minute phases (60 minutes total), recording each
   actual transition in UTC. During on phases verify decoded video and fresh AI overlays; during
   off phases confirm inference continues. Keep the same deployment and camera settings throughout.
4. Collect timestamped service/native and kernel diagnostics and telemetry for the full interval
   in restricted files on the Edge. Native stderr already reaches the agent's journal. Extract
   only reviewed, redacted diagnostics into shared reports; do not dump environments, camera
   configuration, Event payloads, or raw journals into chat or Git.
5. Require no service/native restart, CUDA/buffer-conversion/VisualTracker failure, unexpected
   acquisition loss, or inference stall, and bounded resource/spool growth against recorded limits.
   Record frame/inference progress and preview observations for each phase. Missing observations
   make the result inconclusive; a short run cannot pass the 30–60 minute hardware gate.

The existing soak script's PASS is only a service-level check. It cannot detect a native crash
recovered by `IngestManager.Run`, and it does not sample GPU health, inference progress, or preview
state. Its RTSP connection limit is not a GigE acquisition check. The `verify_*.sh` tools are
scenario-specific: several launch another ingest manager and open cameras. Inspect their ownership
and prerequisites before use; do not run them against the active GigE camera during this soak.

## Important Files

- `AGENTS.md`, `ARCHITECTURE.md`, `PROJECT_STATUS.md`, `ROADMAP.md`
- `docs/qc-audit-2026-09-09.md`
- `docs/decisions/007-native-single-owner-camera-ingest.md`
- `edge-agent/ingest_manager.go`
- `edge-agent/deepstream_events.go`
- `edge-agent/deepstream-runtime/src/ingest_manager.cpp`
- `edge-agent/deepstream-runtime/src/main.cpp`
- `edge-agent/deepstream-runtime/src/yolo_parser.cpp`
- `frontend/components/workflow/deployment/LiveAIMonitor.tsx`
- `ai-service/internal/handler/http/workflow_handler.go`
- `platform-version.yaml`

## Important Constraints

- Inspect Git status/diffs before editing and preserve any user changes; the context review began
  from a clean checkout, which is not proof of deployment or release readiness.
- One native process owns camera acquisition. Do not reintroduce embedded Python/MJPEG MVS owners.
- Keep media on the Edge and preserve outbound Edge/Worker communication.
- Tracking is opt-in; explicit `false` must survive publish/deploy normalization.
- Keep YOLO preprocessing scale at `1/255` in both native configuration writers.
- Never expose camera/device/service credentials or production URLs in logs/docs.
- Native changes require Jetson validation; portable Go tests are insufficient.
- Do not deploy, migrate, restart remote services, or push until explicitly requested.

## Verification

```powershell
Set-Location E:\Projects\AI_PLATFORM\frontend
npm ci
npm run typecheck
npm run lint
npm run build

Set-Location E:\Projects\AI_PLATFORM\ai-service
go test -race ./...
go vet ./...
go build ./...

Set-Location E:\Projects\AI_PLATFORM\edge-agent
go test -race ./...
go vet ./...
go build ./...

Set-Location E:\Projects\AI_PLATFORM
python -m compileall -q ai-worker/python-worker
python -m pytest -q ai-worker/python-worker/tests
```

For this soak, observe the existing deployed binaries and follow the procedure above. Native source
changes separately require CMake builds and applicable hardware tests on a compatible Jetson;
portable validation does not qualify the native runtime.

## Open Questions

- What measured confidence/IoU/input-size settings give acceptable OCR recall on the production
  character dataset?
- What is the required OCR reading order for rotated, multi-line, or partially missing characters?
- Should simultaneous multi-project Edge assignment ever be supported, or remain prohibited?
- What retention/evidence degradation policy is acceptable when an Edge reaches critical disk use?
