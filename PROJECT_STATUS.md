# Project Status

Snapshot: 2026-09-15. “Implemented” below means present in repository source, not necessarily
deployed. Release metadata is not reliable until the version contradiction under Known Issues is
resolved.

## Completed

- TIANYAN browser sign-in now shows only the SRT button (2026-11-30). Production frontend image `ai-frontend-v2:0.1.49-srt` is based on deployed revision `1ed320c`. A browser verified the button and redirect to Keycloak. The FA shared role includes the `tianyan` access role; 2 of 5 FA members have active TIANYAN accounts and both are existing System Administrators. Three accounts are still missing. The password API retains its current configuration.

- Peeko/FA gateway retirement (2026-11-30): removed `peeko.ai`, `admin-digitaltransformation-fa.srt` and `digitaltransformation-fa.srt` by operator instruction. Active gateway: 8 names/IP entries, 39 routes. Backend domain remains for inspection login and existing callers. Production 41/41, retirement 34/34, smoke 10/10 and real backend clients 4/4 pass; graceful reload, backup retained. See `deploy/caddy/README.md`.

- Shared gateway retirement cleanup (2026-11-30): Caddy now publishes 11 names/IP entries and 43 routes. Removed Bifrost/key portal/old LLM/IAM/test-FA, holiday/docs/legacy-admin routing, and the three old AI aliases at the operator's instruction. Material and both curing entries remain unchanged; IP-based access remains. Production verification 47/47, retirement checks 25/25, smoke 10/10 and real clients 5/5 pass. Graceful reload; backup retained. See `deploy/caddy/README.md`.

- Shared gateway migrated to Caddy (2026-11-30): `.9:80/443` serves 19 names/IP entries and 66 routes using the original certificates. Retired IAM API-key exchange/cache and Bifrost body rewriting are omitted. Production verification 80/80 and real allowlisted clients 5/5 pass; nginx/canary remain stopped for rollback. Existing IAM/test-FA/holiday upstream problems remain. See `deploy/caddy/README.md`.

- Gateway certificate compatibility (2026-11-05): dedicated SNI block serves `tianyan.ai.crt` for the new name while old AI names/IP/no-SNI retain `server.crt`. All 17 existing certificate fingerprints are preserved; TLS 1.2/1.3 and read-only AI/backend/LLM/Peeko checks pass. Known DNS/CORS/upstream issues and authenticated app/device checks remain pending. See `deploy/TIANYAN_DOMAIN_ALIAS.md` and `../cert/tools/verify-gateway-cert-compat.py`.

- Peeko gateway publication (2026-10-21): `peeko.ai` -> `.13:8089`, `admin-digitaltransformation-fa.srt` -> `.13:8090` through `.9`, using the existing Root CA. Admin is restricted to workstation `192.168.89.222` by nginx and the service; UFW permits only gateway access to the application ports. Native D068 chat listener, secure cookies, Windows/eight-host aliases, HTTPS and per-client limit checks pass. Real authenticated sign-in/conversation remains untested. See `deploy/PEEKO_GATEWAY.md`.

- FA frontend gateway domains (2026-10-21): `digitaltransformation-fa.srt` proxies to `.6:3003` and production health/login/static asset pass. `test.digitaltransformation-fa.srt` is configured for `.15:3000`, but that upstream times out (504). Both names use the original Root CA and resolve to gateway `.9` on the administrator workstation/eight reachable hosts. See `deploy/FA_FRONTEND_DOMAINS.md`.

- Login proxy (2026-10-21): `POST backend.digitaltransformation-fa.srt/auth/api/login` forwards to `192.168.75.16:8001/api/login` on gateway `.9` and temporary `.11` compatibility ingress. Empty-body validation responses match upstream; backend/AI health passes. Successful authentication was not exercised. See `deploy/AUTH_LOGIN_PROXY.md`.

- Backend gateway cutover (2026-10-21): `backend.digitaltransformation-fa.srt` now terminates TLS on `.9`, forwarding to existing Threadline `.11:7310`, with the original Root CA and existing gateway key. Windows plus eight Linux hosts use the new mapping; frontend `.6` SSH is unavailable, so its old mapping/direct `.11` TLS listener remain as compatibility. See `deploy/BACKEND_GATEWAY_CUTOVER.md`.

- Shared service domains (2026-10-21): Git and Registry use `*.digitaltransformation-fa.srt`; backend `.11` has a dedicated HTTPS entry under the new name. All use the existing Root CA. Windows trust, Gitea canonical URL, Registry catalog/digest, Worker/backend Docker pull and Threadline health/read compatibility pass. Shared aliases reached the administrator workstation and nine Linux hosts; central DNS/other clients and authenticated workflows remain pending. See `deploy/SERVICE_DOMAIN_MIGRATION.md`.

- TIANYAN domain alias (2026-10-21): gateway `.9` serves `tianyan.ai` alongside existing names using the same Root CA; backend browser origins include both domains, with the running API image preserved. HTTPS, frontend asset, API health and CORS allow/deny checks pass. The administrator workstation hosts mapping and normal-name Windows HTTPS are verified; central DNS/other-client rollout and authenticated UI verification remain pending. See `deploy/TIANYAN_DOMAIN_ALIAS.md`.

- Shared public certificate distribution (2026-10-21): `E:\Projects\cert` contains the Root CA, service certificates, legacy certificates, inventory, and a standalone installer. AI_PLATFORM certificate/Jetson installers prefer the shared Root CA and fall back to the administrator PKI folder. Private keys remain in the original PKI folder; live server certificates were not changed. See `../cert/README.md` and `manual-install-cert.md`.

- Shared gateway update (2026-10-06): approved `llm.dxfa.srt` HTTPS endpoint for SRT Agents uses a new leaf from the existing Root CA. Native Responses streaming and CA trust are verified; central DNS and backend-hop TLS remain pending. See `deploy/LLM_GATEWAY_HTTPS.md`.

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
- The Edge Agent local settings UI now has only Connection, Camera setup, and API Token sections;
  saving local settings preserves the provisioned Edge identity and project assignment. This source
  change has not yet been deployed to the Jetson.
- Workflow Deploy Status now exposes a confirmed Stop action for non-terminal deployments. Frontend
  image `1.11.3-stop-deployment` is deployed healthy on production; gateway checks for `/` and
  `/index/ai-initiative` returned 200.
- DeepStream configuration now writes YOLO input scale `1/255` in both native config paths. The
  parser includes low-rate output diagnostics for field investigation.
- Object tracking is opt-in in the current Workflow UI/backend normalization; an explicit `false`
  is preserved.
- Edge preview-overlay messages are routed to the live monitor, and missing snapshot evidence is
  stripped rather than repeatedly flooding the spool.
- TIANYAN / “by piepie” branding is present in current frontend changes.

## In Progress

- Eight-camera preview (2026-11-24, `1268f6j` / `.81.230`): local signalling multiplexes over
  one same-origin WebSocket; native WebRTC callback reference cycles are removed. Original
  native reproduces descriptor exhaustion/SIGSEGV with eight synthetic H.265 cameras; candidate
  passes six rounds with flat idle descriptors, H.264 shared/passthrough and native self-tests.
  Go/JS tests, vet/build and Linux arm64 socket tests pass except the known fixed-date retention
  test. Candidate artifacts/paired rollback installer are staged only; real-camera browser
  acceptance, installation and soak remain pending. See `docs/edge-preview-fix-2026-11-24.md`.

- Edge release updates (2026-11-11, candidate Edge 1.9.42 / API 0.1.21 / UI 0.1.28):
  signed Agent/native bundles, System Admin release publication and manual requests,
  opt-in `auto_idle` policy, persistent jobs/audit, heartbeat delivery, preview/deployment
  safety gates, and independent pair rollback are implemented. PostgreSQL concurrency/
  ownership checks, Linux guard recovery and frontend build pass. Production signing
  trust, migration 037 deployment, one-time device bootstrap, Jetson update/rollback
  acceptance and authenticated browser verification remain pending. Current devices
  retain 1.9.41. See `docs/edge-agent-updates.md` and ADR 010.

- Edge preview failure on `192.168.76.97` (2026-11-11): Agent 1.9.39, camera
  `order-cam1` streaming at 10 FPS, but two direct local WebRTC preview tests receive
  no RTP/frames despite completed ICE. A synthetic H.264 positive control decodes
  successfully. Candidate 1.9.41 reuses a warm Workflow decoder for shared H.264
  preview instead of waiting for the camera's next keyframe. The old runtime fails
  a synthetic long-GOP test; the candidate passes H.264/H.265/passthrough with two
  concurrent viewers, repeated joins, one upstream and shared encoding. Agent/native
  artifacts were installed by the user on the Jetson at 12:33 (2026-11-11); hashes
  match and real preview passes with 10 decoded frames, first frame in 1.56 seconds.
  Frontend Camera node confirmation remains pending. Full Go tests retain one existing
  fixed-date Event-retention test failure; vet/build and all other tests pass.
  Agent is active with zero restarts since installation; camera remains at 10 FPS.
  See `docs/edge-agent-1.9.41.md`.
  The same bundle is installed on `.81.230`, both hashes verified, with no active
  Workflow. Intermittent test-cam preview decodes but takes 18.33s to first frame.
  ARP capture proved another MAC claimed its camera NIC's `.1.110` address. User
  applied `.1.220`; follow-up TCP checks pass 36/36, test-cam preview decodes twice,
  and authenticated RTSP DESCRIBE returns 200 for all eight cameras (H.265).
  See `docs/edge-camera-lan-81-230-2026-11-11.md`.

- Edge installer DNS (2026-11-11): configures only `192.168.100.9` through NetworkManager
  global DNS and systemd-resolved, disables fallback DNS, and checks effective upstreams.
  Bash syntax and isolated checks for the internal-only, foreign-DNS and missing-DNS
  cases pass. Installer integration is pending a privileged installation on a Jetson; the existing
  device resolves `tianyan.ai` through this DNS and returns HTTPS 200.

- Image Measure node (ADR 009, `toolType: "measure"`, operation `line_distance`): native,
  Edge Agent (1.9.35, capability `image_measure_v1`), ai-service (0.1.13) and frontend-v2 (0.1.11)
  are implemented and tested off-device (2026-10-02). It is not built or validated on the Jetson
  yet, and accuracy against physical measurements is pending (plan.md, 2026-10-02 item).
- The cross-component implementation is committed, but release readiness still requires review,
  version reconciliation, a fresh validation pass, release notes, and traceable artifacts.
- GigE/DeepStream reliability work has fixed specific acquisition and preprocessing defects, but its
  long-duration stability test is still outstanding. The native runtime now treats an nvinfer
  buffer-conversion/CUDA-700 failure as process-fatal so the Go supervisor can restart it and replay
  desired topology instead of leaving a poisoned CUDA context alive. This recovery build is running
  on `192.168.98.245`; startup, MVS acquisition, model load, and inference are verified.
- Jetson `192.168.98.245` now runs Edge Agent `1.9.18` with the Hikrobot MVS SDK and an on-device
  native runtime compiled with `HAVE_MVS`; the service and MVS log service are active, the ingest
  manager resolves `libMvCameraControl`, and Jetson NVENC is present. Its saved `server_url` and
  fallback `SERVER_URL` point to `https://192.168.100.9/api/ai`; TCP/443 is reachable from the
  current subnet. The service is active with zero restarts, and both configured camera pipelines
  were observed streaming. Central heartbeat visibility and a live GigE/WebRTC test still need
  confirmation.
- OCR output is still object-level detection. Ordering detected characters into a stable word/result
  requires explicit post-processing rules and validation against the real line/part geometry.
- Training recovery: the Worker image now bundles `yolo26n.pt` at the path used by `train_detect`;
  all 18 Worker tests, image build, and an offline YOLO checkpoint load pass. Production runs
  immutable `1.10.17-yolo26n-bundled`; heartbeat discovery reports `yolo26n.pt`, and its checkpoint
  SHA-256 matches the build. A real GPU training job remains the final smoke test.
- The three Critical QC findings are source-remediated and operationally closed. AI Service runs
  immutable `1.10.9-critical-qc`; the Worker now runs `1.10.17-yolo26n-bundled`. JWT, service-token, S3, and database credentials were
  rotated after backups. `S3_PUBLIC_URL` uses the trusted `ai.dxfa.srt` gateway, Worker registration/
  heartbeat succeeds with verified TLS, anonymous MinIO access returns 403, and signed package
  downloads return 200 from both platform and Edge paths. Microsoft Edge also reaches the object
  origin with certificate validation and receives MinIO `AccessDenied` anonymously.
  SEC-04 and SEC-05 are now deployed with bounded auth throttling, persistent progressive login
  lockout, and a use-case-level 12-character password minimum. Migration 034 and immutable AI
  Service/frontend `1.10.10-auth-hardening` images are deployed provider-first. Browser WebSockets
  use 30-second, path-bound, single-use tickets, so
  access JWTs no longer travel in stream query strings. Other High, Medium, and Low findings remain mostly unimplemented.
  SEC-06 is deployed with one validated HTTP/WebSocket origin allowlist and no cookie JWT fallback;
  production AI Service runs immutable `1.10.11-origin-policy` and passed origin/service smoke tests.
  SEC-07 is deployed with exact method/path matching for Worker job callback exclusions.
  SEC-10 was verified as already protected by global JWT middleware; its Huma operation now also
  declares `requireAuth` explicitly. Both run in production image `1.10.12-front-door`.
  SEC-08 is deployed in immutable AI Service/frontend image `1.10.13-upload-limits`, with
  endpoint-specific multipart request caps, an 8 MB parser memory budget, temporary-file cleanup,
  and streaming MinIO writes for model/video uploads. Production oversized-upload testing returns 413.
  HARD-01 is remediated in source: the retired unauthenticated training-service client and its
  hardcoded HTTP fallback are removed. The legacy Store Model route redirects to Project selection;
  supported project-scoped model and auto-label flows continue through authenticated AI Service APIs.
  Production frontend `1.10.15-hard01` is healthy and the gateway redirect is verified.

## Known Issues

### Training and models

- The production `train_detect` failure was caused by a missing local `yolo26n.pt`, which made
  Ultralytics download it from GitHub during the job. The checkpoint is bundled in the production
  Worker image and discovered by heartbeat. An end-to-end GPU training run remains unverified.
  `yolo26` sizes other than `n` still need their matching checkpoint available locally.

### Runtime and vision

- GigE inference reproduced an `nvinfer` buffer-conversion failure followed by CUDA illegal-address
  error 700 after 24m32s. The original trigger is not yet eliminated. The deployed recovery build
  recognizes the actual GStreamer bus error (`Buffer conversion failed` from an inference element),
  exits non-zero, and delegates clean-context relaunch/topology replay to the Go supervisor. Its
  classifier self-test and healthy post-deploy startup pass. A real recurrence at 10:32:38 on
  September 15 exited with status 1; Go relaunched at 10:32:39 and MVS/inference resumed at
  10:32:40. The old browser WebRTC session did not recover. This proves native recovery, not
  crash-free stability or end-to-end preview recovery.
- A diagnostic native build is staged on `.245` (SHA-256
  `7fd8b00e7d7e121dc4b24fa8cb2e6c9a5fe90cd9469bafe68af9f62dbcd89145`). It raises the preview
  overlay ceiling from 5 to 30 updates/s, validates SDK conversion output lengths, and enables
  five-second acquisition/conversion/encoder/inference diagnostics through
  `EDGE_MEDIA_DIAGNOSTICS`. Jetson build and both native self-tests pass; installation awaits
  operator sudo. Camera-rate, WebRTC statistics, and crash-free soak measurements remain pending.
- `edge-agent/tools/soak_24h.sh` samples service activity/restarts, memory, RTSP connections, and
  spool counts. It does not check native child restarts, GigE frame/inference progress, GPU errors,
  or preview phases. Its PASS alone cannot qualify GigE stability: Go can restart the native
  ingest manager while the systemd service remains active. See the handoff for the required run.
- Live overlay labels can still overlap heavily when a frame contains many detections. The React
  key collision for multiple untracked objects is fixed by keying each box by frame and per-frame
  position, so stale SVG boxes are removed when fresh overlay metadata arrives.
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

- Component release builds now receive versions from `platform-version.yaml`, and CI checks the
  injection wiring/package metadata. New traceable release artifacts still need to be built and
  recorded before `released` can become true.
- `platform-version.yaml` has null artifact digests and `released: false`; it is not proof of the
  binaries currently installed on devices.
- Migrations are plain SQL files without an application-level migration ledger/runner; the audit
  identified this as an operational risk. The filename/checksum runner is now deployed; production
  has a 37-entry ledger and migration 035 repaired the previously missing session definition column.
- MVS SDK installation is external and hardware-specific; portable CI cannot validate native MVS,
  DeepStream, TensorRT, CUDA, GStreamer plugins, or camera network behavior.
- The MVS `.deb` exists under `artifacts/edge-assets`, but the current Jetson install bundle does not
  include it. New-device installation therefore still needs an explicit SDK step before compiling
  the native runtime with `HAVE_MVS`.
- `edge-agent/GIGE_CAMERA_CHECKPOINT.md` contains stale statements from before the GigE data-plane
  bridge and has encoding/readability problems. This status document supersedes it until rewritten.

### Security and technical debt

The detailed evidence and remediation order are in `docs/qc-audit-2026-09-09.md`. SEC-01 through
SEC-05 are fixed and operationally deployed.
Other open findings include transaction/race defects, hardcoded site addresses, and browser token
storage.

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
- Tool-config credentials are `${KEY}` references whose values are entered per deployment, sealed at
  rest with `WORKFLOW_SECRET_KEY`, and delivered only to the owning Edge's Python process
  (`docs/decisions/008-workflow-secret-bindings.md`).

## Recent Changes

- 2026-09-30 (deployed: `ai-service:1.10.23-secret-bindings` with `WORKFLOW_SECRET_KEY`, and
  `ai-frontend-v2:1.0.12-secret-bindings`; edge-agent 1.9.32 not yet installed on any Edge):
  Workflow secret bindings now actually work end to end.
  Previously `${KEY}` was never resolved anywhere. The HTTP tool gained an
  `oauth2_client_credentials` mode: the Edge caches, renews, and single-flights tokens, and retries
  once on 401. Needs `WORKFLOW_SECRET_KEY` on AI Service and edge-agent 1.9.32 on the target Edge.
  The UI (HTTP node editor, Deploy dialog secret fields) is in `frontend-v2`.
  ai-service 0.1.10, edge_agent 1.9.32, frontend (`frontend-v2`) 0.1.10.
- 2026-09-30: deleted the retired MUI `frontend/` (production has served `frontend-v2` since the
  2026-09-17 cutover), its Gitea CD pipeline and `deploy/frontend-cd/`. CI, Dependabot,
  `deploy.ps1` (image `ai-frontend-v2`, host port 3002, `deploy/frontend-v2/docker-compose.yml`) and
  the guides now target `frontend-v2`. The old `ai-frontend` container on `192.168.100.6:3001` is
  still running and was not touched.

- Fixed stale Live AI Monitor SVG detections caused by duplicate React keys when tracking is off,
  and deployed frontend `1.10.16-overlay-fix`. The container is healthy and both direct and gateway
  HTTP smoke checks return 200. The registry returned 503, so the checksum-verified image archive
  fallback was used.
- Made `platform-version.yaml` the component-version source for deployment builds, added Go linker
  injection for AI Service/Edge, build args for Worker/frontend, and CI drift checks. The deployment
  script now uses per-component tags while preserving its explicit `-Version` override.
- Added a migration runner with full-filename/checksum tracking, transactional advisory locking,
  guarded existing-schema baseline mode, immutable-image packaging, and CI execution. Production
  inspection found migration 030 missing while later schema was present; forward migration 035
  repairs the missing session definition. All 37 migrations pass from an empty PostgreSQL database.
  Production was backed up and baselined through 034, migration 035 applied, a normal rerun passed,
  and AI Service `1.10.14-migration-runner` is healthy.
- Added hard multipart body caps and 413 responses across AI Service uploads, reduced multipart
  parsing memory to 8 MB with temporary-file cleanup, and streamed model/video bodies to MinIO.
  Deployed AI Service/frontend `1.10.13-upload-limits`; health, gateway, and oversized-body 413
  checks pass.
- Deployed SEC-07/SEC-10 as immutable `1.10.12-front-door`; exact and nested worker-route probes hit
  their intended auth layers, package search rejects anonymous access, health and Edge Events pass.
- Verified package search was already globally JWT-protected and searches only the curated in-memory
  allowlist; added explicit Huma `requireAuth` plus a path-specific regression test for SEC-10.
- Replaced global worker-callback suffix authentication bypasses with exact registered POST path
  matching for SEC-07; regression tests cover nested, wrong-method, and extra-segment routes.
- Deployed the shared, startup-validated browser origin allowlist for AI Service HTTP CORS and both
  WebSocket upgraders as `1.10.11-origin-policy`, and removed the dormant access-token cookie fallback.
- Deployed migration 034, AI Service, then frontend for SEC-04/SEC-05 as immutable
  `1.10.10-auth-hardening` images. Both containers are healthy; gateway root is 200 and missing-auth
  ticket/stream requests return 401.
- Replaced WebSocket query-string JWTs with authenticated, random 30-second tickets that are bound
  to one stream path and consumed once; job and deployment clients fetch a new ticket per connect.
- Applied migration 034 transactionally to production after a custom-format logical backup and
  verified its restore catalog, users columns/default, constraint/index, and API health.
- Added per-IP and per-employee auth throttling, persistent progressive login lockout, and a
  12-character password minimum for SEC-04. Also corrected the existing password reset persistence
  path so the accepted password hash is written. This source change awaits migration 034 and an
  AI Service rollout.
- Synchronized `deploy/nginx.gateway.prod.conf` with the live gateway topology after the stale
  repository file caused an `/index.html` redirect cycle during the object-route rollout. The live
  frontend, API, curing, admin, holiday, and signed-object routes now coexist and pass smoke checks.
- Deployed the Critical QC AI Service and Worker images in provider-before-consumer order, rotated
  JWT/service/S3 credentials, removed anonymous MinIO access, and provisioned the existing internal
  Root CA into the Worker container so verified TLS registration and heartbeat succeed.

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

Historical validation reported by the previous handoff (not rerun during this context review):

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

- a fresh full-repository validation from the current checkout;
- a clean install on a second/fresh Edge;
- post-fix long-duration GPU/GigE soak;
- reliable GigE still/video evidence end to end;
- migration 033 against a newly created database in the current tree;
- release manifest/tag/checksum agreement.

Current context review verified the clean starting checkout, both native YOLO scale settings,
the Single-ingest v2 WebRTC dispatch, native restart supervision, and the soak script's checks by
source inspection. The controlled hardware soak has not started; target SSH identity, the known
deployment, and Live AI Monitor access remain to be supplied/confirmed.
