# PMIS SMART AI Platform — Plan & Status

**Last updated:** 2026-07-28 · **Owner:** AI Platform team · **Source of truth:** `AI_PLATFORM/plan.md`

> **How to use this file**
> - Want the big picture fast? Read **§1 Status Dashboard** and **§2 Now**.
> - Working on something? Find its phase in **§6 Roadmap** — each phase has a fixed shape:
>   *Goal · Done · Next · Exit*.
> - Finished verified work? Update three places: the phase's **Done/Next**, the **§1 dashboard row**,
>   and add a dated line to **§10 Change Log**. Then bump **Last updated**.
> - Rules for updating live in `rule.md`. Never delete history — mark superseded decisions instead.

---

## 1. Status Dashboard

Legend: ✅ Completed · 🟡 In Progress · ⬜ Planned · ⛔ Blocked

| # | Phase | Status | Where it stands / what's left before done |
|---|-------|:------:|-------------------------------------------|
| 0 | Workspace & Architecture | 🟡 | Repos consolidated, guides written. Left: per-repo CI, ADRs, env topology, version-compat policy. |
| 1 | Identity & Authorization | 🟡 | JWT + refresh, admin guards, project membership. Left: owner/editor/viewer roles, authz tests, audit events. |
| 2 | Dataset & Labeling | 🟡 | Labeling loop, AI-assist, job-linked annotations. Left: dataset snapshots, review states, quality reports. |
| 3 | Model Training & Testing | 🟡 | Train/test/metrics/versions live. Left: reproducibility metadata, version compare, promotion/rollback. |
| 4 | Workflow Builder | 🟡 | Editor, blocks, publish, optimistic lock. Left: hook extraction, migrations, undo/redo, autosave. |
| 5 | Workflow Tool Nodes | 🟡 | Registry + typed editors + Python adapters authored. Left: real runtime execution, custom-tool admin. |
| 6 | Python Runtime & Packages | 🟡 | Admin registry, locks, isolated venvs. Left: install task contract, offline bundles, arch artifacts, scanning. |
| 7 | Edge Deploy & Execution | 🟡 | Registration, heartbeat, deploy API. Left: process supervisor, desired-state reconcile, lifecycle. |
| 8 | Interactive Sessions | ⬜ | Not started. Depends on Edge supervisor + sandbox. |
| 9 | Deploy Ops & Observability | ⬜ | Not started. Logs/metrics/alerts UI. |
| 10 | Admin, Governance & Security | 🟡 | Admin nav, member mgmt, package registry, guards. Left: secret vault, policies, audit browser. |
| 11 | Production Hardening | ⬜ | Not started. Env config, upgrades, rollback, DR, load tests. |
| 12 | Advanced Capabilities | ⬜ | Backlog; gated behind production baseline. |
| 13 | Events, Analytics & Dashboards | 🟡 | Contract + ingestion + Edge delivery done. Left: supervisor auto-emit, schema catalog, analytics, dashboards. |

---

## 2. Now (current focus)

**Phase 13 event pipeline is authored end-to-end but not yet auto-running on Edge.** The immediate
path is to make deployed Workflows actually emit and to surface Events to users.

Next concrete steps (see §7 for the full ordered list):

1. Implement the Edge **Workflow process supervisor** and call `configure_workflow()` per deployment.
2. Wire desired-deployment polling, start/stop/restart recovery, and progress reporting.
3. Add the Event **schema catalog** + project field-discovery API.
4. Build the **Event History** screen to verify real deployed Event flow end to end.
5. Implement **retention cleanup** and prove expired payloads are removed.

> Do not skip the Tool framework by putting new tool-specific logic into the main Workflow editor.

---

## 3. Recently Shipped (2026-07-28)

- **Review fixes:** resolved all six `review.md` tickets — retryable-4xx Event preservation, fair
  dispatch batching, single-pass spool status, cached Python spool quota, collision-free legacy
  `nodeKey` normalization, and frontend+backend blocking of plaintext RTSP credentials — with
  regression tests for each.
- **Event delivery (Edge):** `tools.event.emit` + `configure_workflow()`, atomic durable spool with
  retry/backoff/ack, payload-free logging, and local delivery-health status.
- **Event ingestion & storage (AI Service):** `POST /v1/edge/events` (idempotent, 1 MiB limit,
  contract-enforced, clock-skew guarded), `none`/`full_payload` persistence, migration 020, and the
  project-scoped `GET /v1/projects/{project_key}/events` history API + typed client.
- **Event authoring (Frontend + AI Service):** Event Output Tool node, property editor, and matching
  validation on both sides.
- **Monitoring:** admin full-screen Big Picture editor mapping Zone/Edge/Camera to live fleet data,
  replacing the old SCADA route; added `project_key` to the fleet contract + Edge→Project navigation.
- **Fleet data:** camera soft-delete schema (`cameras.deleted_at` + index) and a local mock seed
  (1 project, 5 Edges, 25 cameras).

Full history is in **§10 Change Log**.

---

## 4. Vision & Principles

Build a production-ready Vision AI platform where factory teams can create and govern AI projects;
collect, label, and version datasets; train, evaluate, publish, and deploy models; compose reusable
Python Workflows visually; connect cameras and industrial services through Edges; run multiple
Workflows per Edge; monitor runtime health; and centrally control packages, permissions, secrets,
and infrastructure. It must stay usable by non-programmers while letting advanced users write
Colab-style Python blocks.

Guiding principles: four separate deployable systems; Projects own everything; drafts editable /
published versions immutable; one Edge → many deployments, one deployment → one Edge; backend owns
authorization/versioning/orchestration; Edge owns devices/sandbox/lifecycle; secrets by binding key
only; clean architecture and typed boundaries required for every feature.

## 5. Core Data Ownership

```text
Project
  ├─ Dataset ─ Image ─ (Ground-truth Annotation | AI-assist Annotation by Job)
  ├─ Label
  ├─ Training Job
  ├─ Model Version
  ├─ Edge ─ Camera
  ├─ Workflow ─ (Draft | Published Version | Runtime Lock)
  ├─ Workflow Deployment ─ (Edge binding | Parameter bindings | Secret bindings | Runtime status)
  ├─ Workflow Event ─ (EventEnvelope v1 metadata | Optional retained payload | Expiry policy)
  └─ Dashboard (planned) ─ (Saved query | Widget | Layout & sharing)
```

## Status definitions & release gates

**Status:** `Planned` (approved, not started) · `In Progress` (active/partial) · `Blocked`
(needs external dependency) · `Completed` (delivered + verified) · `Superseded` (replaced).

**Release gate — every phase must meet before it is Completed:** backend contract documented +
implemented; authorization tested for admin/member/unauthorized; frontend loading/empty/error/
success states; explicit DTOs and domain types; safe migrations with recovery notes; secrets kept
out of source/logs/definitions; relevant unit + integration tests pass; frontend typecheck + build
pass; backend/agent builds pass; `plan.md` updated.

---

## 6. Roadmap

Each phase: **Goal**, **Done** (delivered), **Next** (remaining), **Exit** (completion criteria).

### Phase 0 — Workspace & Architecture Foundation — 🟡
**Goal:** one platform workspace enforcing clean architecture across repos.
**Done:** four repos grouped under `AI_PLATFORM/`; workspace `CLAUDE.md`/`rule.md`/`plan.md` +
per-subsystem guides; clean-architecture + DoD documented; external AI-service boundary; gateway
`192.168.89.15` retained; AI logic removed from Next.js internal APIs; typed Workflow API client;
Workflow component refactor started.
**Next:** per-repo READMEs + dev commands; shared ADR directory; local/staging/prod topology;
service↔worker↔Edge version-compat policy; platform release versioning; CI for all four repos.
**Exit:** every repo builds independently; root docs explain running the whole platform; CI blocks
type/test/build/migration/security failures; cross-service compatibility documented.

### Phase 1 — Identity, Authorization & Project Governance — 🟡
**Goal:** users only see and modify what they're authorized to.
**Done:** JWT access+refresh; frontend refresh-race protection; system-admin flag; shared
permission-aware nav registry; System-Admin route guards; project-membership authz for jobs;
User/Admin menu separation; Manage Member page.
**Next:** owner/editor/viewer roles; documented authz matrices; backend authz tests for every
protected route; session revocation + device listing; audit events (login, roles, package policy,
publish, deploy); standard 401/403/404 UX.
**Exit:** direct URL and direct API calls enforce the same policy; no protected op relies on hidden
UI; authz tests cover all critical resources.

### Phase 2 — Project, Dataset & Labeling Lifecycle — 🟡
**Goal:** reliable path from image ingestion to training-ready datasets.
**Done:** Project-first workspace; task-type CRUD; dataset list + image navigation; click-to-label;
ground-truth display; fast bbox drawing; inline searchable label select; in-canvas box delete;
annotation source/job association; batch AI-assist; job-specific annotation retrieval; auto-label
foundation.
**Next:** import validation + error reporting; bulk select/move/delete; review states
(draft/approved/rejected); dataset snapshots; label-schema migration policy; duplicate detection;
quality + class-distribution reports; labeling autosave/recovery; large-dataset perf tests.
**Exit:** every training job references an immutable dataset snapshot; annotations traceable by
source/user/time/job; labeling stays responsive at target sizes.

### Phase 3 — Model Training, Testing & Version Lifecycle — 🟡
**Goal:** reproducible, observable, deployable model creation.
**Done:** job create/list/detail/cancel + WebSocket stream; JWT-query auth for browser sockets;
split validation; normalized bbox handling; model-size mapping; ONNX baked into worker image; epoch
metrics API; realtime metrics graph + modal; model versions list; model test + video prediction
APIs; job-separated prediction annotations; pretrained-model contract.
**Next:** formal dataset-snapshot reference per job; pre-queue config summary; version detail with
metrics; multi-version compare; confusion matrix / PR curves / per-class metrics; reproducibility
metadata; retention policy; approve/promote/archive/rollback states; task-specific training
(classification/segmentation/pose/OBB); e2e tests with fixture dataset.
**Exit:** a version reproducible from stored config + snapshot; invalid datasets stop before
training; metrics/artifacts survive refresh and deployment.

### Phase 4 — Workflow Builder Foundation — 🟡
**Goal:** compose reusable Python Workflows from connected Tool capabilities.
**Done:** Workflow list/create/detail/save-draft/validate/publish; optimistic lock on `updated_at`;
immutable published versions; React Flow canvas (Python Main + Tool nodes); stable unique `nodeKey`
per instance; Colab-style ordered code blocks; connected-function snippet insertion; Tool property
modal; Packages modal + resolution; Deployment dialog; Camera node (Direct RTSP + Edge Camera);
heartbeat-backed Edge/Camera lists; initial split into types/definition/renderers/camera/deploy.
**Next:** extract editor orchestration into hooks; extract Notebook + Packages UI; Tool component
registry; remove tool-type conditionals from main editor; definition schema migrations; undo/redo +
shortcuts; autosave with conflict recovery; copy/paste + multi-select; validation-to-node
navigation; duplicate/archive/delete when backend supports it; editor + definition tests.
**Exit:** adding a Tool type needs no main-editor change; old definitions migrate deterministically;
unsaved work recoverable; validation errors identify exact node/block/field.

### Phase 5 — Workflow Tool Nodes — 🟡
*(corrected 2026-07-27 from `Planned`; code inspection found real groundwork already in place.)*
**Goal:** expose secure runtime capabilities as typed, reusable Tool nodes.
**Done:** backend static Tool Registry (`toolRegistry` in `workflow_handler.go`) for `camera`,
`http`, `logs`, `model`, `mqtt`, `database`, `storage`, `timer`, `variables` (+ `zone`, `event`),
each with config schema, callable functions, and package constraints; `GET /workflow-tools[/{type}]`;
frontend `components/workflow/tools/` registry (`types.ts`, `SecretBindingInput`, `registry.ts`,
per-tool property editors); `WorkflowTab.tsx` dispatches property/validation/normalization via
`getToolDefinition`/`validateToolConfig`; Python adapter `edge-agent/python_tools/tools.py`.
**Next (gap is real):** **no Tool actually executes yet** — the registry drives palette/snippets/
package declarations, not runtime behavior; Camera is still special-cased inline in the editor
(exit criterion "no tool-type branch in main editor" unmet); capability/permission declarations,
deployment-binding extraction, and a Tool adapter version contract are missing; Custom Tool
Extension (5.5) has no admin registration.

Sub-phases: **5.0 Tool Framework** (typed `ToolDefinition`, registry, normalize/migrate/validate,
generic schema fields, secret binding, capability declarations, deployment-binding extraction,
adapter version, tests) · **5.1 Primitives** (Variables → Logs → Timer) · **5.2 Network** (HTTP →
MQTT, allowlists, SSRF protection, secret-bound creds) · **5.3 Persistence** (Storage → Database,
logical keys, read-only default, parameterized queries, traversal protection) · **5.4 Model Tool**
(deployment/fixed binding, provider select, canonical detection output, artifact/hardware checks) ·
**5.5 Custom Tool Extension** (admin-registered manifests, approved schema subset, versioned
adapters, explicit permissions; no arbitrary shell/plugins/URLs).
**Exit:** no new tool-type branch in `WorkflowTab.tsx`; all configs serializable + versioned;
field-level validation consistent; primitives run in sessions and deployed runtimes; runtime refuses
missing adapters/permissions.

### Phase 6 — Python Runtime & Package Supply Chain — 🟡
**Goal:** install deterministic, approved Python environments on Edges.
**Done:** admin package registry (seeded); allow/disable + version constraints; global package
settings; Workflow package selection + resolution; Edge Runtime Manager foundation; runtime-hash +
requirements-checksum validation; isolated venvs; locked install; runtime cache/reuse; Python
capabilities in heartbeat; Docker image with Python + venv support.
**Next:** finalize runtime-install task contract; Edge polling + atomic claim; progress/complete/
failed/retry reporting; offline wheel bundles; amd64/arm64 artifacts; vulnerability + license
scanning; size/disk quota; runtime GC + reference tracking; admin rebuild/revoke; signed URLs +
checksums; dev-session runtime expiration.
**Exit:** published lock always resolves identically; production Workflows never install at exec
time; offline install supported; vulnerable/revoked packages blockable + traceable.

### Phase 7 — Edge Workflow Deployment & Execution — 🟡
**Goal:** deploy and operate published Workflow versions reliably on Edges.
**Done:** Edge registration + token rotation; heartbeat + camera inventory; model-sync foundation;
deployment API client + create dialog; one deployment → one Edge; Camera nodes map to
heartbeat-reported keys; one Edge → many deployment records.
**Next:** desired-state polling/reconciliation; runtime-install integration; definition/model/secret
download + checksum; Tool adapter init; **Python process supervisor**; start/stop/upgrade/remove/
rollback; desired↔deployed revision reconcile; status/progress reporting; resource limits; restart
policy + crash backoff; graceful shutdown; persistent local state; cleanup only after removal +
reference checks.
**Exit:** Edge converges to backend desired state after restart/network recovery; multiple Workflows
run isolated; rollback restores a healthy version; nothing starts without ready runtime/model/
bindings/secrets.

### Phase 8 — Interactive Workflow Sessions — ⬜
**Goal:** run Python blocks during development without a production deployment.
**Deliverables:** create/get/stop session; target server runtime or selected Edge; run one/all
blocks; ordered stdout/stderr/result/display/tool-events; cancel + timeout; per-session vars/outputs;
temp package env; expiration + cleanup; WebSocket stream; reconnect + history.
**Security:** sandboxed fs/process; network policy; no root; secrets only for bound Tools; output/log
size limits.
**Exit:** a failed block never corrupts the published Workflow; sessions expire + release resources;
output stays tied to the correct block/execution.

### Phase 9 — Deployment Operations & Observability — ⬜
**Goal:** operate the platform without reading container logs by hand.
**Deliverables:** deployment list/detail; start/stop/upgrade/retry/remove/rollback; realtime status
timeline; structured logs searchable by project/Edge/Workflow/deployment/node/block/level; CPU/mem/
GPU/disk/FPS/latency/reconnect/inference metrics; install progress; online/offline + stale-heartbeat
detection; alert rules + notifications; operational audit log; admin health/capacity dashboard.
**Exit:** operators diagnose common failures from the UI; logs/metrics have retention; alerts don't
leak secrets; stale vs offline distinguishable.

### Phase 10 — Administration, Governance & Security — 🟡
**Goal:** centralize policies affecting all projects/packages/Edges/Workflows.
**Done:** Administration nav section; Manage Member; Package Registry; package settings; SCADA/Factory
mapping restricted to System Admin; System-Admin route guards.
**Next:** secret vault + binding management; Edge policy (approved versions, capabilities, quotas);
Tool policy (network/topics/drivers/destinations/permissions); package vuln + license policy;
artifact retention/deletion; audit-event browser; admin Edge inventory + remote diagnostics; worker
inventory + GPU capacity; backup/restore; key/token rotation; security headers, CSP, dependency
scanning, pentest.
**Exit:** every privileged change has actor/time/target/before-after audit data; secret values never
returned after creation; policies enforced in backend + runtime, not only frontend.

### Phase 11 — Production Hardening & Release — ⬜
**Goal:** predictable, recoverable, scalable releases.
**Deliverables:** env-specific config (dev/staging/prod); automated migration checks; backward-compat
rolling upgrades; service/worker/Edge compat matrix; image signing + provenance; SBOM; backup/DR
drills; DB perf + index review; load tests (API/WebSocket/annotations/jobs/heartbeat); large-dataset
+ multi-Edge soak; runbooks + incident procedures; release notes/changelog; SLOs + error budgets.
**Exit:** rollback tested; migrations have recovery plans; platform survives expected worker/Edge
disconnects; critical paths have SLOs + alerting.

### Phase 12 — Advanced Platform Capabilities — ⬜
**Goal:** extend the platform after the production baseline is proven (do not start before dependent
gates are complete).
**Candidates:** Workflow templates + marketplace; reusable subflows; conditional/branching nodes;
distributed Workflows across Edges via messaging; federated dataset collection; active learning +
review queues; auto-retraining policies; A/B + canary model deployment; fleet-wide deployment waves;
centralized feature/event storage; multi-site + multi-tenant isolation; digital-twin integration.

### Phase 13 — Workflow Events, Analytics & User Dashboards — 🟡
**Goal:** make Workflow output an explicit, versioned Event contract users can retain for analytics/
dashboards or deliver without retaining payload.
**Core decisions:** `Event Output` Tool node is the boundary between execution and platform data;
immutable Event schema stored per published version; persistence modes `none`/`full_payload`/
`aggregate_only`; `none` delivers but persists no payload and stays out of normal logs; every Event
uses `EventEnvelope v1`; ingestion is at-least-once, idempotent by `event_id`; query APIs are
tenant/project scoped and schema-aware (no arbitrary table access); large binaries live in object
storage with typed references only; secrets/credentials rejected from schemas and payloads.

Delivery slices (✅ done · ⬜ remaining):
- **13.0 Contract & Authoring:** ✅ Event manifest + editor; ✅ type/version/schema/persistence/
  retention config; ✅ frontend + AI-service validation; ✅ block invalid publish; ✅ snapshot contract
  into version. ⬜ aggregation config (after `aggregate_only`).
- **13.1 Ingestion & Storage:** ✅ authenticated ingestion + ack; ✅ idempotency/limits/schema/
  clock-skew; ✅ metadata + retained-payload storage; ✅ `none` + `full_payload`; ✅ project-scoped
  history API. ⬜ dead-letter + schema catalog; ⬜ `aggregate_only`; ⬜ field-discovery API.
- **13.2 Edge Delivery:** ✅ `tools.event.emit`; ✅ published-definition binding (workflow/deploy/Edge/
  camera/trace); ✅ bounded spool + retry/backoff + ack + reject-new overflow; ✅ payload-free logs +
  no payload dead letters; ✅ payload-free delivery-health status. ⬜ auto-bind from the Workflow
  process supervisor (once it exists).
- **13.3 Analytics Query Layer:** ⬜ typed filter/group/aggregate/time-bucket from schema catalog;
  retention jobs + rollups + indexes; query limits + tenant isolation + field policy; saved queries.
- **13.4 Dashboard & Report Builder:** ⬜ pick Event type + fields; KPI/table/time-series/category/
  distribution widgets; persist layout/filters/queries/sharing/schema-version; schema-evolution
  handling; export + scheduled delivery (after queries stable).

**First vertical slice status:** ✅ node in palette · ✅ configure type/schema/persistence · ✅ consistent
frontend+backend rejection · ✅ published Workflow preserves contract · ⬜ automatic Edge emission
(waits for supervisor) · ✅ AI Service acks + stores per mode · ⬜ Event History screen (API + client
exist).
**Exit:** same contract enforced at authoring/emission/ingestion/query; duplicates don't create
duplicate Events; `none` leaves no retained payload anywhere; a user can build a widget from
discoverable retained fields; retention + authz have automated tests.

---

## 7. Immediate Execution Order

Foundation complete: `EventEnvelope v1` + authoring + validation + immutable contract; ingestion with
idempotency + `none`/`full_payload`; Edge emission + durable spool + retry/backoff + ack + local
health; project Event history API + typed client.

Next work, in order:

1. Edge **Workflow process supervisor**; auto-call `configure_workflow()` per published deployment.
2. Desired-deployment polling; start/stop/restart recovery; deployment progress reporting.
3. Event **schema catalog** + project field-discovery API.
4. **Event History** screen to verify real deployed Event flow end to end.
5. **Retention cleanup**; prove expired payloads are removed.
6. Finalize `aggregate_only`, rollup definitions, aggregate storage.
7. Safe analytics filter/group/aggregate/time-bucket APIs.
8. Saved query definitions.
9. First dashboard widgets: KPI, table, time series.
10. Workflow clean-code extraction + typed Tool capability/permission declarations.
11. Variables/Logs/Timer runtime behavior via the supervisor.
12. Interactive sessions + execution streaming.
13. HTTP + MQTT Tools, then Storage/Database/Model Tools.
14. Deployment observability, security hardening, production release gates.

## 8. Milestones

- **A — Data→Model loop:** Phases 1–3. Authorized users create a project, label reproducible data,
  train/evaluate/publish a model.
- **B — Workflow authoring:** Phases 4, 5.0, 5.1. Create/validate/publish/test basic Workflows with
  Camera/Variables/Logs/Timer.
- **C — Deterministic Edge runtime:** Phases 6–7. A published Workflow + lock deploys to one Edge and
  recovers after restart.
- **D — Industrial integration:** Phases 5.2–5.4. HTTP/MQTT/Storage/Database/Model used safely.
- **E — Interactive development:** Phase 8.
- **F — Operable fleet:** Phases 9–10.
- **G — Production release:** Phase 11.
- **H — Event→Dashboard loop:** Phases 13.0–13.4. A Workflow emits a governed Event and a user turns
  its retained fields into a project dashboard without direct DB access.

## 9. Reference

### 9.1 Cross-Service Contracts to Finalize
- **Service → Worker:** job claim/lease; progress + metrics; cancellation; artifacts + checksums;
  immutable dataset snapshot; worker capability + version.
- **Service → Edge Agent:** heartbeat capabilities; runtime-install claim + progress; desired
  deployment revision; deployment manifest; signed artifact downloads; parameter + secret bindings;
  start/stop/upgrade/remove/rollback; logs/metrics/execution events; `EventEnvelope v1` ingestion +
  ack + idempotency + retry + offline-spool limits.
- **Frontend → Service:** typed API schemas; consistent response envelope + problem details;
  pagination + filters; optimistic locking; WebSocket reconnect + history fallback; Event schema
  discovery + safe analytics queries + versioned dashboard definitions.

### 9.2 Testing Strategy
- **Frontend:** definition parse/normalize/validate; Event editor schema/persistence; Tool property +
  dialog components; API error + optimistic-lock integration; e2e project/labeling/training/Workflow/
  deploy.
- **AI Service:** repository + usecase units; authorization table tests; migration tests; API contract
  tests; concurrent job/draft/deploy; Event schema validation + duplicate ingestion + retention +
  `none` payload-erasure.
- **AI Worker:** dataset fixtures; bbox/polygon conversion; zero-label + invalid-split failures;
  metrics extraction; artifact upload + cancellation.
- **Edge Agent:** runtime hash/checksum; install failure/recovery; desired-state reconcile; multi-
  deployment isolation; camera binding + reconnect; process supervision + cleanup; Event envelope +
  retry + ack + offline-spool + overflow.
- **System:** full data→model→deploy; offline Edge recovery; worker restart during training; service
  restart during WebSocket; package revocation; rollback + DR.

### 9.3 Security Baseline
JWT for users; per-device token for Edge; service token for workers/internal; least-privilege authz;
secret-vault references only; signed artifacts + checksums; package allowlist + locked deps; sandboxed
Workflow execution; no arbitrary shell/package URLs; SSRF protection; fs-traversal protection;
parameterized SQL; structured secret-redacted logs; audit trail for privileged + deployment actions.

### 9.4 Observability Baseline
Every service/runtime emits: structured timestamped logs; request/correlation ID; project/job/
Workflow/deployment/Edge/node/block IDs where applicable; health/readiness/version; operation
duration; stable error code; redacted error message; core resource metrics.

### 9.5 Known Risks & Mitigations
- **Legacy frontend complexity** → incremental extraction; no unrelated rewrites; build after
  structural changes; tests around extracted behavior.
- **Workflow sandbox** → non-root isolated process/container; capability-based Tools; resource/fs/
  network/process limits; no runtime package installation from code.
- **Edge connectivity** → desired-state reconciliation; local persistence; offline bundles; retry +
  backoff; idempotent operations.
- **Package supply chain** → admin registry; exact locks + hashes; vuln scanning; signed wheel
  bundles; arch-specific artifacts.
- **Data/model quality** → dataset validation; class-distribution + annotation review; immutable
  snapshots; reproducibility metadata; approval gates.

---

## 10. Change Log

### Completed by 2026-07-27
- Workspace consolidation + platform instruction files; frontend/backend separation for AI APIs;
  Project-first navigation; User/Administration menu separation; Pull Installer AI + AI Mimic Diagram
  removed from navigation.
- Dataset/labeling performance improvements; in-canvas box deletion; image→labeling navigation.
- Training/testing/model-versions/metrics-history + realtime graph; job-specific prediction
  annotations; auto-label API flow; worker dataset + model-size fixes.
- Workflow backend endpoints + frontend API client; editor/notebook/Tool-nodes/Packages/Camera/deploy
  UI; Python package admin registry + settings UI; Edge Runtime Manager foundation; initial Workflow
  clean-code refactor.
- Backend static Tool Registry (initially nine manifests) with generic frontend palette/snippet
  consumption — metadata only, no runtime execution yet (ahead of prior Phase 5 status).

### 2026-07-28
- Added an idempotent local-dev seed (1 active mock project, 5 online Edges, 5 cameras each = 25),
  wired into local PostgreSQL Compose init, with docs to apply it to an existing DB. (Live DB execution
  unavailable — Docker socket inaccessible in that environment.)
- Replaced the admin Mimic AI SCADA route with `/index/monitoring` (Project & Edge Monitoring) on the
  authenticated `/v1/admin/edges` fleet endpoint; added auto Project→Edge→Camera graph, draggable
  persisted layout, resizable zones, refresh/error/loading, controls, minimap; removed the obsolete
  `/index/scada-ai` page (training editor now renders its run preview locally).
- Fixed the camera soft-delete contract for fleet monitoring: `cameras.deleted_at`, matching Go domain
  field, active-camera index; mock seeding restores soft-deleted cameras on rerun.
- Iterated monitoring topology to a vertical single-line layout, then **superseded** it after design
  review with a full-screen manual Big Picture editor (draw zones/assets/connections; map
  Zone/Edge/Camera to live resources; Edit vs Monitor modes).
- Exposed each Edge's stable `project_key` in the fleet contract + Edge-node context menu that
  navigates Monitoring → mapped Project.
- Defined the Phase 13 Event→Dashboard architecture, delivery slices, contract boundaries, retention
  modes, and first vertical slice.
- Added `EventEnvelope v1` domain contract + Event Output Tool manifest (`none`/`full_payload`); added
  the Event Output property editor + matching frontend/AI-service validation.
- Added migration `020_workflow_events.sql` (project/time + event-type indexes, optional retained
  payload, expiry metadata); applied locally and verified healthy service startup + OpenAPI + live
  `workflow_events` schema.
- Added Edge-token-authenticated `POST /v1/edge/events` (1 MiB limit, contract enforcement, payload
  schema checks, 5-minute clock-skew guard, idempotent ack by `event_id`); added JWT/project-authorized
  `GET /v1/projects/{project_key}/events` (filter + pagination) + typed frontend client.
- Added Edge runtime `tools.event.emit(tool_key, payload)` + `configure_workflow()` binding; atomic
  permission-restricted filesystem spool shared by Python + Go with configurable item/byte limits +
  reject-new overflow; Go delivery via per-device token with persisted exponential retry, ack deletion,
  duplicate-ack handling, and payload-free logging/permanent-rejection cleanup; payload-free delivery
  health (spool depth/bytes, retrying, oldest Event, last ack, delivery error) in the local status API.
- **Verification:** AI Service `go test ./...` (Event tests cover `none`, `full_payload`, duplicate,
  invalid payload); Edge Agent `go test ./...` + `go vet ./...` + standalone build; 5 Python Event Tool
  tests; Docker image builds and imports `event` + `configure_workflow`; unauthenticated ingestion
  rejected with 401. Frontend has no Event/Workflow-Tool TypeScript errors; two unrelated pre-existing
  errors remain (marker status, release chart formatter).
- **Review remediation:** resolved all six `review.md` tickets — retryable-4xx Event preservation
  (only HTTP 400 is a permanent drop), fair dispatch batching (backoff records don't consume the batch
  limit), single-pass spool status (removed the dead `eventSpoolStatus` second scan), shared cached
  Python spool quota (O(1) capacity check via `.event-quota.json` + file lock), collision-free legacy
  `nodeKey` normalization, and frontend+backend blocking of plaintext RTSP credentials
  (`validateDraftSecrets` at draft save). Added regression tests for each; all suites re-run green.

---

## 11. Plan Maintenance

After each verified task: (1) update the phase Status + move items Done→/Next; (2) update the §1
dashboard row; (3) add a dated §10 Change Log line with verification; (4) note limitations/follow-ups;
(5) bump **Last updated**; (6) preserve superseded decisions rather than deleting them. See `rule.md`.
