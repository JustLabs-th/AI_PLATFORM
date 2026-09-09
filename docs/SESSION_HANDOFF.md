# Session Handoff

## Project

SRT Vision Intelligence Platform (S-VIP), by piepie, is an internal industrial-vision platform with
a Next.js UI, Go control plane, Python GPU Worker, and Go/C++ Jetson Edge runtime. It manages the path
from datasets and models through Workflows, Edge deployment, live DeepStream monitoring, Events,
evidence, and dashboards while keeping camera media on the Edge.

## Current State

The repository contains a broad, uncommitted cross-component feature/fix set. Central Edge Registry,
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

- Changes are still dirty/uncommitted and versions disagree.
- GigE stability after the recent fixes has not passed a recorded 30–60 minute soak.
- Overlay labels/keys need correction when tracking is disabled.
- GigE exact-frame evidence and branch self-recovery remain incomplete.
- Critical security findings in `docs/qc-audit-2026-09-09.md` remain open.

## Recommended Next Task

Run a controlled GigE soak on the target Jetson with a known deployment, Live AI Monitor alternately
enabled/disabled, and timestamped system/native logs. First establish whether the prior GPU crash is
gone. If stable, fix the frontend detection-key/label overlap and then package a version-consistent
release candidate. Do not tune OCR thresholds or add features while runtime stability is unknown.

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

- Preserve the user's existing dirty worktree; inspect diffs before editing.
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

On the Jetson, build the CMake targets and use `edge-agent/tools/soak_24h.sh` plus the relevant
`edge-agent/deepstream-runtime/tools/verify_*.sh` scripts. Record exact binary hashes and service logs.

## Open Questions

- What measured confidence/IoU/input-size settings give acceptable OCR recall on the production
  character dataset?
- What is the required OCR reading order for rotated, multi-line, or partially missing characters?
- Should simultaneous multi-project Edge assignment ever be supported, or remain prohibited?
- What retention/evidence degradation policy is acceptable when an Edge reaches critical disk use?
