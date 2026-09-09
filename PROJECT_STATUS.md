# Project Status

Snapshot: 2026-09-09. This repository has a large uncommitted working tree spanning all four
components. “Implemented” below means present in that working tree. Release metadata is not reliable
until the version contradiction under Known Issues is resolved.

## Completed

- Four independent deployables and their HTTP/Event/storage boundaries are established.
- Dataset, labeling, model training/import, Workflow authoring/versioning/deployment, Events,
  evidence, project dashboards, Project Members, Worker Monitor, and Live AI Monitor have concrete
  frontend and backend implementations.
- Migration `033_central_edge_registry.sql`, backend registry/assignment/access-control logic, and an
  admin Edge Registry UI are present. Edge model and serial number are part of the central record.
- Worker self-registration/heartbeat/job pull and training/prediction handlers are implemented.
- Edge single-ingest v2, deployment reconciliation, model/runtime management, Event spool, evidence
  manager, resource limits, and disk guardian are implemented with Go tests.
- Native GigE/MVS discover/read/apply/reset, ROI controls, WebRTC preview, and shared inference ingest
  are present in the C++ runtime behind optional `HAVE_MVS` support.
- DeepStream configuration now writes YOLO input scale `1/255` in both native config paths. The
  parser includes low-rate output diagnostics for field investigation.
- Object tracking is opt-in in the current Workflow UI/backend normalization; an explicit `false`
  is preserved.
- Edge preview-overlay messages are routed to the live monitor, and missing snapshot evidence is
  stripped rather than repeatedly flooding the spool.
- S-VIP / “by piepie” branding is present in current frontend changes.

## In Progress

- The current cross-component changes are not committed as a coherent release. They need review,
  version reconciliation, a clean validation pass, release notes, and a scoped commit.
- GigE/DeepStream reliability work has fixed specific acquisition and preprocessing defects, but its
  long-duration stability test is still outstanding.
- OCR output is still object-level detection. Ordering detected characters into a stable word/result
  requires explicit post-processing rules and validation against the real line/part geometry.
- Production/security hardening recorded in `docs/qc-audit-2026-09-09.md` is mostly unimplemented.

## Known Issues

### Runtime and vision

- A previous GigE run showed `nvinfer` buffer-conversion/CUDA/VisualTracker crashes after roughly
  18 minutes. Tracking is now opt-in and alignment/retry/preprocessing fixes exist, but no recorded
  30–60 minute post-fix soak proves the crash is gone.
- Live overlay labels can overlap heavily. With tracking disabled, React keys derived only from
  track/class identity can collide for multiple untracked objects; rendering needs a unique per-box
  key and clearer label placement.
- Current confidence near `0.81` reduced false positives in one live run but may suppress small OCR
  characters. Thresholds and input resolution need measured dataset/camera tuning, not guesswork.
- Native parser diagnostic output includes sample tensor rows. It is useful temporarily but should
  be gated by a debug flag or removed after diagnosis.
- Exact-frame still evidence for the GigE path is not established. The Edge-side MVS binding does
  not supply the same snapshot/evidence path used by RTSP, while the evidence guard only prevents a
  retry flood.
- Native evidence failure clears `evidence_dir`; Go does not yet receive a structured failure and
  therefore cannot automatically rebuild that branch.
- Zone evaluation currently considers all detected classes. A per-zone class allowlist is absent and
  multi-class models can increase Event/evidence volume unexpectedly.

### Release and operations

- `edge-agent/main.go` reports `1.9.18`, while recent deployment/build naming used `1.9.19`; and
  `platform-version.yaml` declares Edge Agent `1.0.5`. These identifiers must be reconciled.
- `platform-version.yaml` has null artifact digests and `released: false`; it is not proof of the
  binaries currently installed on devices.
- Migrations are plain SQL files without an application-level migration ledger/runner; the audit
  counts this as an operational risk.
- MVS SDK installation is external and hardware-specific; portable CI cannot validate native MVS,
  DeepStream, TensorRT, CUDA, GStreamer plugins, or camera network behavior.
- `edge-agent/GIGE_CAMERA_CHECKPOINT.md` contains stale statements from before the GigE data-plane
  bridge and has encoding/readability problems. This status document supersedes it until rewritten.

### Security and technical debt

The detailed evidence and remediation order are in `docs/qc-audit-2026-09-09.md`. P0 findings include
literal/default secrets, public MinIO access, and the Worker TLS-verification bypass. Other open
findings include auth route matching, login/rate-limit weaknesses, query-string tokens, permissive
WebSocket origins, unbounded multipart buffering, transaction/race defects, hardcoded site
addresses, and browser token storage.

## Current Decisions

- Keep frontend, AI Service, AI Worker, and Edge Agent independently deployable.
- Keep real-time media at the Edge and use outbound pull/reconciliation for Workers and Edges.
- System admins own the Edge Registry; an Edge is assigned to at most one project at a time.
- One native ingest manager owns each physical camera acquisition and branches preview/inference/
  evidence from that feed.
- Use native optional MVS integration, not embedded Python, for GigE camera ownership/configuration.
- Model class names come from verified model artifact metadata; users should not silently redefine
  the model's label order at deployment time.
- Object tracking defaults off and is enabled only when workflow behavior needs stable identities.
- Generated Python is bounded metadata logic; runtime-owned capture/inference loops are not generated.

## Recent Changes

- Added the central admin Edge Registry, assignment controls, Edge model/serial/access fields, and
  project-scoped read-only Edge presentation.
- Added Worker Monitor and Project Members UI/API integration.
- Added Edge disk-pressure cleanup and spool/evidence quotas.
- Replaced Python/MJPEG GigE handling with C++ MVS control and WebRTC signalling, then connected the
  GigE camera to shared DeepStream ingest.
- Added live image settings, free ROI/crop controls, auto/read/reset operations in the Edge console.
- Fixed Workflow code-generation validation so bounded iteration is allowed while unbounded/heavy
  sequence patterns remain rejected.
- Fixed YOLO preprocessing scale, preview-overlay routing, MVS retry behavior, missing-still flood,
  and tracker opt-in handling.

## Validation Status

Recorded during the current development session:

- AI Service: `go test ./...`, `go vet ./...`, and `go build ./...` passed after relevant handler and
  Workflow changes.
- Edge Agent: `go test ./...`, `go vet ./...`, and `go build ./...` passed after preview-overlay and
  supervision changes.
- Frontend: TypeScript type-check and production build passed; lint was reported clean apart from
  its existing warning baseline during the larger change set.
- Native targets (`ai-edge-ingest-manager`, `ai-deepstream-runtime`, and `libai_yolo_parser.so`) were
  built on a Jetson during the session.
- Operator screenshots/logs showed the GigE camera feeding live video, a configured zone, TensorRT
  detections, bounding boxes, and non-zero object counts in Live AI Monitor.

Not yet validated:

- a fresh full-repository validation from the exact current dirty working tree;
- a clean install on a second/fresh Edge;
- post-fix long-duration GPU/GigE soak;
- reliable GigE still/video evidence end to end;
- migration 033 against a newly created database in the current tree;
- release manifest/tag/checksum agreement.
