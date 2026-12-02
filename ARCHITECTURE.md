# Architecture

This document describes the repository as inspected on 2026-09-09. “Current” means implemented in
the present working tree; it does not imply that every change is committed or deployed. Planned and
legacy behavior are separated below.

Operational domain update (2026-10-21): the AI gateway serves `tianyan.ai`; shared Git,
Registry and backend services use the new domain inventory. Threadline has a separate
TLS entry through the shared gateway `.9` forwarding to `.11:7310`; a direct-host
listener remains temporarily for a pending client hosts update. AI frontend/backend placement remains separate. See
[service domain migration](deploy/SERVICE_DOMAIN_MIGRATION.md).

Operational gateway update (2026-11-30): the shared gateway on `192.168.100.9` now uses Caddy 2.11.9 on Docker bridge networking with ports 80/443 published. Existing certificates and client allowlists remain; nginx is retained stopped for rollback. Retired IAM API-key exchange/cache and Bifrost response-body substitution are omitted. See [Caddy gateway runbook](deploy/caddy/README.md).

Gateway publication cleanup (2026-11-30, after migration): active inventory is 11 names/IP entries and 43 routes. Bifrost/key-portal/old LLM/IAM/test-FA host routes, holiday/docs/legacy admin proxies and the three old AI aliases are retired. Material and both curing entries on TIANYAN/IP remain unchanged. DNS/PKI/upstream installations were not removed; retired hosts are not forwarded to surviving applications. See the current section of the [gateway runbook](deploy/caddy/README.md).

Latest gateway cleanup (2026-11-30): Peeko, its admin hostname and FA production hostname are no longer published. Active inventory is 8 names/IP entries and 39 routes. The backend domain remains for inspection/company-login dependencies. Upstream installations and DNS/PKI data remain; this change affects gateway routing only.

## System context

Edge software releases follow ADR 010: System Admin publishes immutable Ed25519-signed
Agent/native bundles to private object storage. Per-device manual requests or opt-in
`auto_idle` policy create persistent update jobs. Authenticated outbound heartbeats offer
short-lived download URLs only to compatible, trusted, guard-ready bundle updaters.
The Edge owns preview/Workflow safety checks, installation journaling, and independent
rollback of both executables. Signing private keys remain offline; providers deploy
before the one-time device bootstrap and UI. See [update runbook](docs/edge-agent-updates.md).

TIANYAN separates its control plane from the real-time media plane. A browser uses the frontend and AI
Service. GPU Workers pull central jobs. Edge Agents pull desired deployments and operate cameras.
PostgreSQL stores domain records; S3-compatible storage holds large media and model artifacts.

```mermaid
flowchart LR
    B[Browser] -->|HTTPS, user JWT| G[Gateway /api/ai]
    G --> F[Next.js frontend]
    G --> A[Go AI Service]
    A --> P[(PostgreSQL)]
    A --> S[(S3 / MinIO)]
    W[Python GPU Worker] -->|service token; pull jobs| A
    W --> S
    E[Go Edge Agent] -->|device token; pull desired state/events| A
    E <--> N[C++ ingest manager]
    N --> C[RTSP or GigE cameras]
    N --> D[DeepStream / TensorRT]
    D --> L[Python metadata main(event)]
    D --> V[WebRTC preview + overlay metadata]
    D --> X[Evidence buffer]
```

## Current implemented architecture

### Frontend

`frontend-v2/` is a Next.js App Router application (Tailwind CSS 4 + daisyUI, standard `next start`,
no custom server). It provides project, dataset, labeling, model, workflow, deployment, Event
history, dashboard, Live AI Monitor, project-member, Worker-monitor, package-registry, and central
Edge-registry screens. Authenticated AI API calls go through `frontend-v2/lib/aiAuth.ts`;
feature-specific modules own DTOs and response-envelope unwrapping. The browser does not run
inference or receive Edge/service secrets; deploy-time secret-binding values are write-only (ADR 008).
The previous MUI `frontend/` (with a custom Socket.IO server) was deleted on 2026-09-30.

### AI Service control plane

`ai-service/cmd/api/main.go` composes a Chi router and Huma OpenAPI handlers. Its packages follow
handler -> use case -> repository -> domain boundaries. Major API families under `/v1` cover:

- authentication, projects and membership;
- datasets/media, annotations, training/prediction jobs, models and imported artifacts;
- Workers, heartbeats, job pull/progress/artifact/completion;
- Workflows, immutable versions, sessions, runtime/package resolution and deployments;
- the admin Edge Registry plus device heartbeat/config/deployment polling;
- camera capture/live-preview signalling;
- Events, evidence, analytics and project dashboards.

The gateway mounts this API under `/api/ai` and strips the prefix. User routes use JWTs, Worker
routes use `SERVICE_TOKEN`, and Edge routes use per-device bearer tokens. Some streaming/device
paths bypass global JWT middleware and authenticate in their handlers; this makes route matching a
security-sensitive interface.

### Persistence and storage

PostgreSQL is the system of record for users, projects, membership, datasets, jobs, models,
Workflows/versions/runtimes/deployments, Edge inventory/assignment, Events/evidence metadata, and
dashboard definitions. SQL migrations are in `ai-service/migrations/` and are forward-only.
Migration 033 changes Edge ownership to a central registry and permits an unassigned Edge.

Large images, videos, evidence, packages, and model artifacts use S3-compatible storage through
`ai-service/pkg/storage/s3.go`. The service uses an internal endpoint and returns controlled browser
download URLs. Current source keeps the bucket private and signs authorized downloads, including
Worker/Edge model delivery and curated package wheels. Production currently binds MinIO only to the
platform host's private interface for those signed downloads; a dedicated TLS object gateway remains
the intended endpoint. Repository Compose supplies loopback-bound MinIO for local/development use.

In-memory hubs coordinate job/deployment streams, camera capture, and live-preview sessions.
Consequently those interactive sessions do not survive an AI Service restart; durable job,
deployment, and Event state remains in PostgreSQL/device spools.

### AI Worker

`ai-worker/python-worker/` is a stateless Python/CUDA process. It registers and heartbeats, pulls a
job, downloads the dataset/artifacts, runs training/verification/prediction code, reports progress,
uploads artifacts, and completes the job. The implemented YOLO training path validates split input
and produces model metadata/artifacts. Workers require no inbound control port.

### Edge Agent and native runtime

Local monitor signalling (2026-11-24 source candidate): `/live` and `/display` share one
same-origin `/api/live/socket` WebSocket per page for keyed previews, SDP/ICE and overlay
fallback. Legacy local SSE/POST routes remain compatible; camera media still travels directly
by WebRTC. Production installation/browser acceptance are pending; see
`docs/edge-preview-fix-2026-11-24.md`.

`edge-agent/` is a long-running Go process, normally managed by systemd. It owns local configuration,
device authentication, heartbeat, desired-state reconciliation, model/runtime installation,
deployment supervision, durable Event/evidence delivery, health telemetry, disk guarding, and a
Basic-Auth local console on port 9090.

With `SINGLE_INGEST_V2=true`, Go starts `ai-edge-ingest-manager` and exchanges newline-delimited JSON
over stdin/stdout. The C++ process owns camera acquisition and builds GStreamer/DeepStream branches
for decode, TensorRT inference, optional tracking, zones, evidence, and WebRTC preview. This avoids
opening one RTSP/GigE camera separately for each consumer. `preview_overlay` messages carry bounding
boxes/zone metadata independently of encoded video.

Workflow Python is a bounded metadata stage: native code emits canonical per-frame/transition data
to `main(event)` and the returned `EventLog` controls retained Events/evidence. It is not the frame
capture or inference loop.

The Edge disk guardian bounds the event spool and pending evidence, clears stale temporary files
under pressure, and under critical pressure prunes old rolling-video segments and inactive legacy
models. It intentionally preserves configuration, credentials, deployments, runtimes, and the
active model.

### Camera paths

- RTSP/IP cameras: the native ingest manager opens the source and branches frames locally. Camera
  credentials stay on the Edge.
- GigE/Hikrobot MVS: native integration is compiled behind `HAVE_MVS`, discovers devices and applies
  exposure, gain, pixel format, flip, and sensor ROI through MVS C APIs. One worker thread owns the
  exclusive camera handle. The Go agent correlates `mvs_discover`, `mvs_read`, and `mvs_apply`
  NDJSON requests and relays WebRTC SDP/ICE through the local console.
- In the current worktree, GigE is also connected to shared ingest/inference; preview can attach to
  the shared feed. The MVS SDK is an external installation, normally found under `/opt/MVS`.

### Important contracts and protocols

| Interface | Current protocol | Ownership |
|---|---|---|
| Browser -> AI Service | HTTPS JSON/OpenAPI; JWT | AI Service authorizes; frontend unwraps DTOs |
| Worker -> AI Service | HTTPS JSON/multipart/WebSocket; service token | Worker pulls; AI Service owns jobs |
| Edge -> AI Service | HTTPS JSON/long-poll; device token | AI Service desired state; Edge reconciles |
| Edge -> native runtime | NDJSON over child-process stdin/stdout | Go supervises; C++ owns media pipelines |
| Native runtime -> browser | WebRTC H.264 media; relayed SDP/ICE | Edge owns session/media |
| Edge -> AI Service | `EventEnvelope v1` plus evidence upload | Edge produces; AI Service validates/stores |
| Artifact storage | S3-compatible API and short-lived URLs | AI Service coordinates access |

## Deployment topology and assumptions

- Browser traffic enters through a trusted HTTPS gateway. PostgreSQL, object storage internals,
  camera networks, Workers, and Edges are not browser-facing.
- AI Service and frontend are container deployables; PostgreSQL may be external and MinIO is defined
  in Compose. Workers run in CUDA-capable containers.
- Edge Agent runs directly on NVIDIA Jetson with JetPack 6.x and DeepStream 7.1. Native binaries and
  parser libraries are installed under `/usr/local`; mutable state is under `/var/lib/edge-agent`.
- Edge and Worker connectivity is outbound so factory devices need no public inbound control port.
- GigE requires a camera-facing NIC with routing configured not to replace the Edge's normal default
  route, plus a compatible MVS SDK.

## Planned architecture (not yet implemented or fully verified)

- Reliable recovery of a failed native evidence branch via structured NDJSON status and supervisor
  reconciliation.
- Per-zone class allowlists propagated from the frontend definition through the manifest to native
  filtering.
- Production hardening in `docs/qc-audit-2026-09-09.md`, including private object storage, strict
  TLS/auth boundaries, upload limits, migration tracking, and removal of site-specific defaults.
- Long-duration hardware qualification for GigE inference/preview/evidence and the ten-camera target.

## Legacy or superseded architecture

- Project users previously registered and owned Edge records. Migration 033 and current handlers
  replace this with an admin-owned central registry and explicit project assignment.
- Early GigE operations spawned embedded Python MVS scripts and an MJPEG preview. Current code uses
  native MVS APIs and WebRTC; do not restore the competing Python camera owner.
- Separate preview/capture processes were allowed to reopen a camera. Current single-ingest design
  makes one native process the acquisition owner.
- Several legacy frontend/dashboard paths and site-specific fallbacks remain in the tree; they are
  tracked as hardening work and must not be treated as the preferred integration pattern.
