# PMIS SMART AI Platform - Full System Plan

Last updated: 2026-07-28
Plan owner: AI Platform team
Source of truth: `AI_PLATFORM/plan.md`

## 1. Vision

Build a production-ready Vision AI platform that allows factory teams to:

- create and govern AI projects;
- collect, label, and version datasets;
- train, evaluate, publish, and deploy models;
- compose reusable Python workflows visually;
- connect cameras and industrial services through Edge devices;
- operate multiple Workflows on one Edge;
- monitor runtime health, logs, metrics, and deployment history;
- control packages, permissions, secrets, and infrastructure centrally.

The platform must remain usable by non-programmers while allowing advanced users to write Python code blocks similar to Colab.

## 2. Product Principles

1. Frontend, backend, GPU worker, and Edge runtime are separate deployable systems.
2. Projects own datasets, labels, models, Edges, Workflows, and deployments.
3. Workflow drafts are editable; published Workflow versions are immutable.
4. One Edge may run multiple Workflow deployments.
5. One Workflow deployment targets exactly one Edge.
6. Workflow definitions remain reusable across Edges through deployment bindings.
7. Backend controls authorization, dependency resolution, versioning, and orchestration.
8. Edge Agent controls local devices, package installation, sandboxed execution, and process lifecycle.
9. Secrets are referenced by binding keys and are never stored in Workflow JSON or frontend code.
10. Clean architecture and typed boundaries are required for every new feature.

## 3. Workspace and System Components

```text
AI_PLATFORM/
  frontend/             Frontend
  ai-service/          Backend API and control plane
  ai-worker/           GPU training and prediction worker
  edge-agent/          Edge runtime and device agent
```

### 3.1 Frontend

Responsibilities:

- authentication UX and session refresh;
- project, dataset, labeling, model, Edge, Workflow, and admin screens;
- React Flow Workflow editor;
- Colab-style Python notebook;
- typed API clients;
- deployment and runtime status presentation.

Must not:

- run training, inference, Python, or package installation;
- store Edge credentials or secret values;
- implement AI Service APIs as Next.js internal routes.

### 3.2 AI Service

Responsibilities:

- JWT authentication and authorization;
- project membership and admin policy;
- dataset, annotation, model, job, Edge, Workflow, runtime, and deployment APIs;
- immutable versioning and optimistic locking;
- Tool Registry and package registry;
- dependency resolution and runtime locks;
- worker and Edge orchestration;
- audit history and status persistence.

### 3.3 AI Worker

Responsibilities:

- claim training and prediction jobs;
- download datasets and model artifacts;
- validate dataset splits and labels;
- train and export models;
- report progress and epoch metrics;
- create prediction annotations associated with job IDs;
- upload verified artifacts.

### 3.4 Edge Agent

Responsibilities:

- register and authenticate as one Edge device;
- report heartbeat, capabilities, cameras, cached runtimes, and deployments;
- install locked Python runtimes in isolation;
- resolve local Camera bindings;
- execute published Workflow versions;
- manage multiple Workflow processes;
- report logs, metrics, progress, status, and errors;
- enforce resource and security policies.

### 3.5 Current Implementation Snapshot

As of 2026-07-28, the workspace contains the following verified capabilities.

#### Frontend

Available:

- authentication, Project-first navigation, datasets, labeling, training, testing, model versions, metrics, Edge, Workflow, package, and administration screens;
- React Flow Workflow editor with Python blocks, Tool palette, properties, validation, publishing, versions, runtime/package controls, and deployment UI;
- Event Output Tool editor for event type, schema version, object payload schema, `none`/`full_payload` persistence, and retention;
- typed Event history API client;
- admin Project & Edge Monitoring Big Picture editor with manual zones, assets, links, live Edge/Camera mapping, drag/drop, fullscreen, themed controls/minimap, pipeline animation/properties, label toggle, Edit/Monitor modes, zone color, and Edge-to-Project navigation.

Known limitations:

- no Event history, analytics, dashboard-builder, or report-builder screen yet;
- three unrelated TypeScript errors remain in marker status, release chart formatting, and the training SCADA node icon;
- Workflow editor clean-code extraction is not complete.

#### AI Service

Available:

- JWT authentication, project authorization, datasets, labels, annotations, jobs, models, Edges/Cameras, Workflows, immutable versions, deployments, runtime/package registry, and worker/Edge contracts;
- static Tool Registry including Event Output;
- Event Output validation during Workflow validation/publishing;
- `EventEnvelope v1` domain contract;
- Edge-authenticated `POST /v1/edge/events`;
- idempotency by `event_id`, 1 MiB envelope limit, published-contract enforcement, initial JSON payload-schema validation, and five-minute future clock-skew protection;
- `none` and `full_payload` persistence controlled by the published Workflow, not by the Edge request;
- project-authorized `GET /v1/projects/{project_key}/events` with event-type filter and pagination;
- migration 020 and live local `workflow_events` table with project/time, event-type/time, and expiry indexes.

Known limitations:

- schema catalog and field discovery are not implemented;
- `aggregate_only`, retention cleanup worker, saved analytics queries, rollups, and dashboard definitions are not implemented;
- schema validation currently covers object root, required fields, and core JSON field types; full JSON Schema semantics are not implemented;
- Event API authorization needs dedicated integration/table tests beyond current use-case tests.

#### Edge Agent

Available:

- device registration, Edge-token authentication, heartbeat, camera status, model synchronization, runtime-manager foundation, and local status UI;
- Python `tools.event.emit(tool_key, payload)` producing `EventEnvelope v1`;
- `configure_workflow()` binding published Tool node configuration and immutable deployment identity;
- atomic permission-restricted filesystem Event spool;
- configurable item/byte bounds with reject-new overflow;
- Go-owned authenticated delivery, persisted retry/backoff, acknowledgement cleanup, and duplicate acknowledgement handling;
- payload-free handling of permanent rejection;
- local Event delivery health showing spool depth/bytes, retry count, oldest Event, last acknowledgement, and delivery error;
- Docker image includes the Python Tool library and Event spool configuration.

Known limitations:

- the Workflow process supervisor does not exist yet, so it does not automatically launch published Workflows or call `configure_workflow()`;
- multi-deployment lifecycle, restart recovery, resource limits, log streaming, and runtime isolation are not complete;
- Event spool encryption at rest and centrally configurable limits are not implemented.

#### Verified Local Environment

- local PostgreSQL migration 020 applied successfully;
- local AI Service rebuilt and healthy;
- AI Service `go test ./...` passes;
- Edge Agent `go test ./...`, `go vet ./...`, and standalone build pass;
- Python Event Tool tests pass;
- Docker image `ai-platform-edge-agent:event-phase13` builds and imports `event` plus `configure_workflow`;
- unauthenticated Event ingestion is rejected with HTTP 401.

## 4. Core Data Ownership

```text
Project
  |- Dataset
  |   |- Image
  |   |- Ground-truth Annotation
  |   `- AI-assist Annotation by Job
  |- Label
  |- Training Job
  |- Model Version
  |- Edge
  |   `- Camera
  |- Workflow
  |   |- Draft
  |   |- Published Version
  |   `- Runtime Lock
  |- Workflow Deployment
  |   |- Edge binding
  |   |- Parameter bindings
  |   |- Secret bindings
  |   `- Runtime status
  |- Workflow Event
  |   |- EventEnvelope v1 metadata
  |   |- Optional retained payload
  |   `- Expiry policy
  `- Dashboard (planned)
      |- Saved query
      |- Widget
      `- Layout and sharing policy
```

## 5. Status Definitions

- `Planned`: approved but not started.
- `In Progress`: implementation is active or partially delivered.
- `Blocked`: cannot proceed without an external dependency or decision.
- `Completed`: delivered and verified against acceptance criteria.
- `Superseded`: replaced by a newer documented decision.

## 6. Release Gates

Every phase must meet these gates before completion:

- backend contract documented and implemented;
- authorization tested for admin, project member, and unauthorized user;
- frontend loading, empty, error, and success states implemented;
- API DTOs and domain types explicit;
- migrations reversible or safely forward-only with documented recovery;
- secrets excluded from source, logs, and persisted Workflow definitions;
- relevant unit and integration tests pass;
- frontend TypeScript and production build pass;
- backend and agent builds pass;
- plan updated with delivered behavior and known limitations.

## 7. Phased Roadmap

### Phase 0 - Workspace and Architecture Foundation

Status: `In Progress`

Objective:

- establish one platform workspace and enforce clean architecture across repositories.

Completed:

- grouped all four source repositories under `Projects/AI_PLATFORM`;
- preserved original repositories;
- added workspace-level `CLAUDE.md`, `rule.md`, and `plan.md`;
- documented clean architecture and Definition of Done;
- established external AI Service boundary;
- retained gateway address `192.168.89.15`;
- removed new AI functionality from Next.js internal APIs;
- created typed Workflow API client;
- began Workflow component refactoring.

Remaining:

- add repository-specific READMEs and development commands;
- add shared architecture decision record directory;
- document local, staging, and production environment topology;
- define version compatibility between service, worker, and Edge Agent;
- define release versioning for the full platform;
- add CI pipelines for all four projects.

Exit criteria:

- every repository builds independently;
- root documentation explains how to run the complete platform;
- CI blocks type, test, build, migration, and security failures;
- cross-service compatibility policy is documented.

### Phase 1 - Identity, Authorization, and Project Governance

Status: `In Progress`

Objective:

- ensure users only see and modify resources they are authorized to use.

Completed:

- JWT access and refresh flow;
- frontend refresh-token race protection;
- system-admin flag support;
- shared permission-aware navigation registry;
- System Admin route guards;
- project membership authorization for job access;
- User and Administration menu separation;
- Manage Member admin page.

Remaining:

- enforce consistent project roles: owner, editor, viewer;
- document all authorization matrices;
- add backend authorization tests for every protected route;
- add session revocation and device/session listing;
- add audit events for login, role changes, package policy, publish, and deployment;
- add a standard frontend 401, 403, and 404 experience.

Exit criteria:

- direct URL access and direct API calls enforce the same policy;
- no protected operation depends only on hidden UI;
- authorization tests cover all critical resources.

### Phase 2 - Project, Dataset, and Labeling Lifecycle

Status: `In Progress`

Objective:

- provide a reliable path from image ingestion to training-ready datasets.

Completed:

- Project is the primary workspace;
- project task type create, update, and display;
- dataset list and image navigation;
- image click opens labeling;
- ground-truth annotation display;
- fast bounding-box drawing;
- inline searchable label selection;
- in-canvas deletion for existing boxes;
- annotation source and job association;
- batch AI-assist annotations;
- job-specific annotation retrieval;
- auto-label job flow foundation.

Remaining:

- dataset import validation and detailed error reporting;
- bulk image selection, move, and delete;
- annotation review states: draft, approved, rejected;
- dataset versions or immutable training snapshots;
- label schema changes and migration policy;
- duplicate-image detection;
- annotation quality reports and class-distribution charts;
- autosave/recovery for interrupted labeling;
- performance tests for large datasets.

Exit criteria:

- every training job references an immutable, reproducible dataset snapshot;
- annotations are traceable by source, user, timestamp, and optional job;
- labeling remains responsive at target dataset sizes.

### Phase 3 - Model Training, Testing, and Version Lifecycle

Status: `In Progress`

Objective:

- make model creation reproducible, observable, and deployable.

Completed:

- training job create, list, detail, cancel, and WebSocket stream;
- JWT query authentication for browser WebSockets;
- dataset split validation;
- normalized bounding-box handling with missing image dimensions;
- model-size mapping;
- ONNX dependencies baked into worker image;
- epoch metrics history API;
- realtime metrics graph and expanded modal;
- model versions list;
- model testing and video prediction APIs;
- prediction annotations separated by job ID;
- pretrained model API contract.

Remaining:

- formal dataset snapshot reference on every training job;
- job configuration summary before queueing;
- model version detail with final and historical metrics;
- comparison of multiple model versions;
- confusion matrix, PR curves, per-class metrics, and artifacts;
- reproducibility metadata: code version, worker image, seed, packages, GPU;
- retention policy for jobs and artifacts;
- model approval, promotion, archive, and rollback states;
- task-specific training for classification, segmentation, pose, and OBB;
- end-to-end automated tests with a small fixture dataset.

Exit criteria:

- a model version can be reproduced from stored configuration and dataset snapshot;
- failed or invalid datasets stop before expensive training;
- metrics and artifacts remain available after refresh and deployment.

### Phase 4 - Workflow Builder Foundation

Status: `In Progress`

Objective:

- let users compose reusable Python Workflows from connected Tool capabilities.

Completed:

- Workflow list, create, detail, save draft, validate, and publish;
- optimistic locking using `updated_at`;
- immutable published versions;
- React Flow canvas with Python Main and Tool nodes;
- stable unique `nodeKey` per Tool instance;
- Colab-style ordered Python code blocks;
- connected function snippets inserted into active blocks;
- Tool property modal;
- Packages modal and dependency resolution;
- Deployment dialog;
- Camera node with Direct RTSP and Edge Camera modes;
- Edge and Camera lists from heartbeat-backed data;
- initial split into types, definition parser, node renderers, Camera fields, and deployment dialog.

Remaining:

- extract editor orchestration into focused hooks;
- extract Notebook and Packages UI;
- implement Tool component registry;
- remove Tool-type conditionals from main editor;
- add definition schema version migrations;
- add undo/redo and keyboard shortcuts;
- add autosave with conflict recovery;
- add copy/paste and multi-select;
- add validation navigation that focuses the invalid node or block;
- add Workflow duplicate, archive, and delete operations when backend supports them;
- add focused editor and definition tests.

Exit criteria:

- adding a Tool type does not require modifying the main editor;
- old definitions migrate deterministically;
- unsaved work can be recovered;
- validation errors identify exact node, block, and field.

### Phase 5 - Workflow Tool Nodes

Status: `In Progress` (corrected 2026-07-27; was recorded as `Planned` but code inspection found real backend/frontend groundwork already in place)

Objective:

- expose secure runtime capabilities through typed, reusable Tool nodes.

Completed:

- backend static Tool Registry (`toolRegistry` map of `domain.ToolManifest` in `ai-service/internal/handler/http/workflow_handler.go`) publishing manifests for `camera`, `http`, `logs`, `model`, `mqtt`, `database`, `storage`, `timer`, and `variables`, each with a JSON Schema `config_schema`, callable `functions` with Python snippets, and declared runtime package constraints;
- `GET /workflow-tools` and `GET /workflow-tools/{type}` endpoints (`ai-service/internal/handler/http/workflow_handler.go`) backing the frontend palette;
- frontend modular Tool Registry directory created (`components/workflow/tools/`) with `types.ts`, `SecretBindingInput.tsx`, `registry.ts`, and specialized property editors (`CameraToolProperties`, `HttpToolProperties`, `MqttToolProperties`, `DatabaseToolProperties`, `StorageToolProperties`, `ModelToolProperties`, `PrimitiveToolsProperties`, `GenericToolProperties`);
- refactored `WorkflowTab.tsx` to dispatch tool node property rendering, validation, and normalization via `getToolDefinition` and `validateToolConfig`, removing inline tool-type conditional branches from the editor;
- created Python runtime tool adapter module (`edge-agent/python_tools/tools.py`) implementing `tools.camera`, `tools.http`, `tools.logs`, `tools.model`, `tools.mqtt`, `tools.database`, `tools.storage`, `tools.timer`, and `tools.variables` for Edge runtime workflow execution.

Remaining (gap is larger than previously recorded):

- no Tool actually executes anywhere in the platform: there is no Python adapter implementing `tools.http`, `tools.mqtt`, `tools.logs`, `tools.variables`, `tools.timer`, `tools.storage`, `tools.database`, or `tools.model` in `edge-agent` or `ai-worker`; the registry today only drives palette metadata, snippet text, and package-dependency declaration, not runtime behavior;
- `addTool`/property-editor logic in `WorkflowTab.tsx` still special-cases Camera inline (`isCameraType` branches), so the Phase 5.0 exit criterion "no new Tool-type branch in the main editor" is not met;
- no `components/workflow/tools/` registry directory exists on the frontend as required by `CLAUDE.md`;
- capability/permission declarations, the secret-binding field component, deployment-binding extraction, and a Tool adapter version contract are not implemented;
- Custom Tool Extension (5.5) has no admin-registration mechanism.

#### Phase 5.0 - Tool Framework

Deliverables:

- typed `ToolDefinition` interface;
- property-component registry keyed by Tool type;
- config normalization, migration, and validation registry;
- generic JSON Schema fields for approved schema subset;
- secret-binding field;
- capability and permission declarations;
- deployment-binding extraction;
- Tool adapter version contract;
- tests for multiple instances, stable keys, validation, and snippets.

Exit criteria:

- no new Tool-type branch is added to `WorkflowTab.tsx`;
- all Tool configs are serializable and versioned;
- field-level validation is consistent.

#### Phase 5.1 - Runtime Primitive Tools

Order:

1. Variables
2. Logs
3. Timer

Variables:

- typed defaults;
- required and deployment-overridable parameters;
- `get`, `set`, and `exists`;
- unique variable names;
- no secrets.

Logs:

- debug, info, warning, and error;
- structured JSON-safe fields;
- automatic Workflow, deployment, Edge, node, and block context;
- secret redaction.

Timer:

- interval, cron, delay, and manual modes;
- timezone and overlap policy;
- `sleep`, `now`, `elapsed`, and `reset`;
- runtime-enforced timeout.

Exit criteria:

- primitives run in interactive sessions and deployed Edge runtimes;
- restart and cancellation behavior is deterministic.

#### Phase 5.2 - Network Tools

Order:

1. HTTP
2. MQTT

HTTP:

- approved destinations and methods;
- timeout, retry, backoff, response-size limits;
- authentication through secret bindings;
- SSRF and metadata endpoint protection.

MQTT:

- broker, TLS, QoS, retain, keepalive, reconnect;
- topic allowlists;
- secret-bound credentials and certificates;
- publish, subscribe, read-latest, and connection status.

Exit criteria:

- network policies are controlled by Admin/backend;
- runtime errors never expose credentials;
- disconnected and timeout states are observable.

#### Phase 5.3 - Persistence Tools

Order:

1. Storage
2. Database

Storage:

- Workflow workspace, Edge cache, and object storage modes;
- logical keys instead of host paths;
- quota and retention;
- traversal protection;
- streaming for large objects.

Database:

- approved drivers;
- read-only default;
- parameterized queries;
- timeout, row limit, and connection pool policy;
- stored procedure support;
- secret-bound connection details.

Exit criteria:

- no Tool can escape its filesystem or database policy;
- package dependencies come from the Admin registry;
- destructive operations require explicit permission.

#### Phase 5.4 - Model Tool

Deliverables:

- deployment-selected or fixed model binding;
- provider selection: automatic, CPU, CUDA, TensorRT, OpenVINO;
- confidence, IoU, class filter, input size, and batch configuration;
- `predict`, `predict_batch`, `get_classes`, and `get_model_info`;
- canonical detection output types;
- artifact checksum and hardware compatibility validation.

Exit criteria:

- Model Tool uses published model artifacts only;
- model loading is cached;
- input and output conventions are stable across training, testing, and Workflow runtime.

#### Phase 5.5 - Custom Tool Extension

Deliverables:

- Admin-registered Tool manifests;
- approved JSON Schema subset;
- versioned runtime adapters;
- explicit network, storage, device, and secret permissions;
- audit trail for Tool type and version.

Non-goals for first release:

- arbitrary shell commands;
- user-uploaded executable plugins;
- arbitrary package or Git URLs.

Exit criteria:

- unknown or incompatible Tools fail validation before deployment;
- runtime refuses missing adapters or permissions.

### Phase 6 - Python Runtime and Package Supply Chain

Status: `In Progress`

Objective:

- install deterministic, approved Python environments on Edge devices.

Completed:

- admin package registry with seeded packages;
- package allow/disable and version constraints;
- global package settings;
- Workflow package selection and resolution;
- Runtime Manager foundation in Edge Agent;
- runtime hash validation;
- requirements checksum verification;
- isolated virtual environments;
- locked package installation;
- runtime cache and reuse;
- Python runtime capabilities in heartbeat;
- Docker image includes Python and virtual environment support.

Remaining:

- finalize runtime installation task contract;
- Edge polling and atomic claim;
- progress, complete, failed, and retry reporting;
- wheel bundle generation for offline Edges;
- platform-specific runtime artifacts for amd64 and arm64;
- vulnerability and license scanning;
- package size and disk quota policy;
- runtime garbage collection and reference tracking;
- admin rebuild and revoke controls;
- signed URLs and artifact checksum verification;
- development-session runtime expiration.

Exit criteria:

- published runtime lock always resolves to the same packages;
- production Workflows never install arbitrary packages at execution time;
- offline Edge installation is supported;
- vulnerable or revoked packages can be blocked and traced.

### Phase 7 - Edge Workflow Deployment and Execution

Status: `In Progress`

Objective:

- deploy and operate published Workflow versions reliably on Edge devices.

Completed:

- Edge registration and token rotation;
- heartbeat and camera inventory;
- model synchronization foundation;
- deployment API client and frontend create dialog;
- one deployment selects one Edge;
- Camera nodes map to heartbeat-reported Camera keys;
- one Edge may own multiple deployment records.

Remaining:

- Edge deployment polling or desired-state reconciliation;
- runtime installation integration;
- definition, model, and secret download;
- checksum verification;
- Tool adapter initialization;
- Python process supervisor;
- start, stop, upgrade, remove, and rollback;
- desired revision and deployed revision reconciliation;
- deployment status and progress reporting;
- resource limits for CPU, memory, GPU, disk, and process count;
- restart policy and crash backoff;
- graceful shutdown and cancellation;
- persistent local state across Edge restart;
- cleanup only after deployment removal and reference checks.

Exit criteria:

- Edge converges to backend desired state after restart or network recovery;
- multiple Workflows run without interfering with one another;
- rollback restores a previously healthy immutable version;
- no deployment starts without ready runtime, model, bindings, and secrets.

### Phase 8 - Interactive Workflow Sessions

Status: `Planned`

Objective:

- execute Python blocks during Workflow development without publishing a production deployment.

Deliverables:

- create, get, and stop session;
- session target: server runtime or selected Edge;
- run one block or all blocks;
- ordered stdout, stderr, result, display data, and Tool events;
- execution cancellation and timeout;
- per-session variables and outputs;
- temporary package environment;
- session expiration and cleanup;
- WebSocket execution stream;
- reconnect and history retrieval.

Security:

- sandboxed filesystem and process;
- network policy;
- no root execution;
- secret access limited to explicitly bound Tools;
- output and log size limits.

Exit criteria:

- a failed block does not corrupt the published Workflow;
- sessions expire and release resources;
- output remains associated with the correct block and execution.

### Phase 9 - Deployment Operations and Observability

Status: `Planned`

Objective:

- make the platform operable without reading container logs manually.

Deliverables:

- deployment list and detail;
- start, stop, upgrade, retry, remove, and rollback controls;
- realtime status timeline;
- structured logs searchable by project, Edge, Workflow, deployment, node, block, and level;
- CPU, memory, GPU, disk, FPS, latency, reconnect, and inference metrics;
- runtime installation progress;
- Edge online/offline and stale-heartbeat detection;
- alert rules and notification integration;
- audit log for operational actions;
- health and capacity dashboard for admins.

Exit criteria:

- operators can diagnose common failures from the UI;
- logs and metrics have retention policies;
- alerts avoid leaking sensitive values;
- stale and offline states are distinguishable.

### Phase 10 - Administration, Governance, and Security

Status: `In Progress`

Objective:

- centralize policies that affect all projects, packages, Edges, and Workflows.

Completed:

- Administration navigation section;
- Manage Member;
- Package Registry;
- package settings;
- Mimic AI Scada and Factory Mapping restricted to System Admin;
- System Admin route guards.

Remaining:

- secret vault and binding management;
- Edge policy: approved versions, runtime capabilities, quotas;
- Tool policy: network, topics, drivers, destinations, permissions;
- package vulnerability and license policy;
- artifact retention and deletion policy;
- audit event browser;
- admin Edge inventory and remote diagnostics;
- worker inventory and GPU capacity management;
- backup and restore controls;
- key and token rotation policy;
- security headers, CSP, dependency scanning, and penetration testing.

Exit criteria:

- every privileged change has actor, timestamp, target, and before/after audit data;
- secret values are never returned after creation;
- policies are enforced in backend and runtime, not only frontend.

### Phase 11 - Production Hardening and Release

Status: `Planned`

Objective:

- make releases predictable, recoverable, supportable, and scalable.

Deliverables:

- environment-specific configuration for development, staging, and production;
- automated migration checks;
- backward-compatible rolling upgrades;
- service, worker, and Edge Agent compatibility matrix;
- container image signing and provenance;
- SBOM generation;
- backup and disaster recovery drills;
- database performance and index review;
- load tests for API, WebSocket, annotations, jobs, and heartbeat;
- large-dataset and multi-Edge soak tests;
- deployment runbooks and incident procedures;
- release notes and changelog;
- monitoring SLOs and error budgets.

Exit criteria:

- rollback procedure is tested;
- migrations have recovery plans;
- platform survives expected worker and Edge disconnects;
- critical paths have defined SLOs and alerting.

### Phase 12 - Advanced Platform Capabilities

Status: `Planned`

Objective:

- extend the stable platform after the production baseline is proven.

Candidates:

- Workflow templates and marketplace;
- reusable subflows;
- conditional and branching visual nodes;
- distributed Workflows across multiple Edges through messaging;
- federated dataset collection;
- active learning and human review queues;
- automatic model retraining policies;
- A/B and canary model deployment;
- fleet-wide deployment waves;
- centralized feature and event storage;
- multi-site and multi-tenant isolation;
- advanced factory digital-twin integration.

These capabilities must not begin until their dependent production gates are complete.

### Phase 13 - Workflow Events, Analytics, and User Dashboards

Status: `In Progress`

Objective:

- make Workflow output an explicit, versioned Event contract that users can either retain for analytics and custom dashboards or deliver without retaining its payload.

Core decisions:

- use an `Event Output` Tool node as the explicit boundary between Workflow execution and platform data;
- store an immutable Event schema with each published Workflow version;
- start with persistence modes `none`, `full_payload`, and `aggregate_only`;
- `none` delivers the Event but does not persist its payload or include it in normal logs;
- every Event uses `EventEnvelope v1` with `event_id`, `event_type`, `occurred_at`, project, Workflow version, Edge, source, schema version, payload, and trace metadata;
- Event ingestion is at-least-once and idempotent by `event_id`;
- keep query APIs tenant/project scoped and schema-aware; dashboards never query arbitrary database tables directly;
- keep large binary data outside the Event row in object storage and place only typed references in the payload;
- reject secrets and credentials from Event schemas and payloads.

Delivery slices:

#### Phase 13.0 - Event Contract and Workflow Authoring

- [x] add the Event Output Tool manifest and dedicated property editor;
- [x] define event type, schema version, JSON output schema, `none`/`full_payload` persistence, and retention;
- [x] validate Event configuration in both frontend and AI Service;
- [x] prevent publishing when the Event contract is invalid;
- [x] snapshot the Event contract into the immutable Workflow version;
- [ ] add aggregation configuration after `aggregate_only` semantics are finalized.

#### Phase 13.1 - Event Ingestion and Storage

- [x] add authenticated Edge Event ingestion and acknowledgement APIs;
- [x] implement idempotency, payload limits, initial schema validation, and future clock-skew handling;
- [x] add Event metadata and retained-payload storage;
- [x] implement `none` and `full_payload`;
- [x] add project-scoped Event history API;
- [ ] add dead-letter and schema catalog storage;
- [ ] implement `aggregate_only`;
- [ ] add field-discovery API.

#### Phase 13.2 - Edge Delivery

- [x] implement `tools.event.emit(tool_key, payload)` in the Edge runtime;
- [x] add published-definition binding for Workflow, deployment, Edge, optional camera, and trace context;
- [x] add bounded offline spool, persisted retry with backoff, acknowledgement, and reject-new overflow policy;
- [x] keep payload content out of delivery logs and delete permanently rejected records instead of retaining payload dead letters;
- [ ] call the published-definition binding automatically from the Workflow process supervisor when that supervisor is implemented;
- [x] expose spool depth/bytes, oldest Event time, retry count, last acknowledgement, and delivery error through local Edge status without leaking payload content.

#### Phase 13.3 - Analytics Query Layer

- build typed filter, group, aggregate, and time-bucket APIs from the Event schema catalog;
- add retention jobs, rollups, and indexes for common time/project/event queries;
- enforce query limits, time ranges, tenant isolation, and field-level policy;
- expose saved query definitions reusable by reports and dashboards.

#### Phase 13.4 - User Dashboard and Report Builder

- let users choose an Event type and schema fields;
- support KPI, table, time-series, category, and distribution widgets;
- persist dashboard layout, filters, widget query definitions, sharing policy, and schema version;
- provide graceful handling when Event schemas evolve;
- add report export and scheduled delivery only after dashboard queries are stable.

First vertical slice:

- [x] Event Output node appears in the Workflow palette.
- [x] User configures an event type, payload schema, and `none` or `full_payload`.
- [x] Frontend and backend reject invalid configurations consistently.
- [x] A published Workflow preserves the Event contract.
- [ ] Edge emission, spool, retry, and acknowledgement code exists, but automatic execution waits for the Workflow process supervisor.
- [x] AI Service acknowledges and stores metadata plus payload according to the selected mode.
- [ ] Project-scoped Event history API and frontend client exist, but the Event History screen is not implemented.

Exit criteria:

- the same published Event contract is enforced at authoring, Edge emission, ingestion, and query time;
- duplicate delivery does not create duplicate Events;
- `none` mode leaves no retained payload in Event tables, logs, or dead-letter records;
- a user can build a dashboard widget from discoverable retained Event fields;
- retention and authorization behavior have automated tests.

## 8. Delivery Roadmap

### Milestone A - Stable Data-to-Model Loop

Target phases:

- Phase 1
- Phase 2
- Phase 3

Outcome:

- authorized users can create a project, label reproducible data, train, evaluate, and publish a model.

### Milestone B - Stable Workflow Authoring

Target phases:

- Phase 4
- Phase 5.0
- Phase 5.1

Outcome:

- users can create, validate, publish, and test basic Workflows with Camera, Variables, Logs, and Timer.

### Milestone C - Deterministic Edge Runtime

Target phases:

- Phase 6
- Phase 7

Outcome:

- a published Workflow and runtime lock deploy to one Edge and recover after restart.

### Milestone D - Industrial Integration

Target phases:

- Phase 5.2
- Phase 5.3
- Phase 5.4

Outcome:

- Workflows safely use HTTP, MQTT, Storage, Database, and Model capabilities.

### Milestone E - Interactive Development

Target phases:

- Phase 8

Outcome:

- users run code blocks interactively with controlled Tool access and visible output.

### Milestone F - Operable Fleet

Target phases:

- Phase 9
- Phase 10

Outcome:

- admins operate packages, secrets, Edges, workers, deployments, logs, metrics, and policies from the platform.

### Milestone G - Production Release

Target phases:

- Phase 11

Outcome:

- the platform has tested upgrades, rollback, backup, monitoring, security, and incident procedures.

### Milestone H - Event-to-Dashboard Loop

Target phases:

- Phase 13.0
- Phase 13.1
- Phase 13.2
- Phase 13.3
- Phase 13.4

Outcome:

- a Workflow emits a governed Event and a user can turn its retained fields into a project dashboard without direct database access.

## 9. Immediate Execution Order

The next implementation work should follow this order:

Completed foundation:

- `EventEnvelope v1`, Event Output authoring, frontend/backend validation, and immutable published contract;
- Event ingestion with idempotency and `none`/`full_payload`;
- Edge Event emission, bounded durable spool, retry/backoff, acknowledgement, and local delivery health;
- project Event history backend API and typed frontend client.

Next work:

1. Implement the Edge Workflow process supervisor and automatically call `configure_workflow()` for each published deployment.
2. Connect desired deployment polling, start/stop/restart recovery, and deployment progress reporting.
3. Add Event schema catalog and project field-discovery API.
4. Add an Event History screen to verify real deployed Event flow end to end.
5. Implement retention cleanup and prove that expired payloads are removed.
6. Finalize `aggregate_only`, rollup definitions, and aggregate storage.
7. Build safe analytics filter/group/aggregate/time-bucket APIs.
8. Add saved query definitions.
9. Build the first user dashboard widgets: KPI, table, and time series.
10. Complete Workflow clean-code extraction and typed Tool capability/permission declarations.
11. Implement Variables, Logs, and Timer runtime behavior through the process supervisor.
12. Connect interactive sessions and execution streaming.
13. Implement HTTP and MQTT Tools, followed by Storage, Database, and Model Tools.
14. Add deployment observability, security hardening, and production release gates.

Do not skip the Tool framework by placing new Tool-specific logic into the main editor.

## 10. Cross-Service Contracts to Finalize

### Service to Worker

- job claim and lease;
- progress and metrics;
- cancellation;
- artifacts and checksums;
- immutable dataset snapshot;
- worker capability and version.

### Service to Edge Agent

- heartbeat capabilities;
- runtime installation claim and progress;
- desired deployment revision;
- deployment manifest;
- signed artifact downloads;
- parameter and secret bindings;
- start, stop, upgrade, remove, and rollback;
- logs, metrics, and execution events.
- `EventEnvelope v1`, ingestion acknowledgement, idempotency, retry, and offline-spool limits.

### Frontend to Service

- typed API schemas;
- consistent response envelope;
- consistent problem details;
- pagination and filters;
- optimistic locking;
- WebSocket reconnect and history fallback.
- Event schema discovery, safe analytics queries, and versioned dashboard definitions.

## 11. Testing Strategy

### Frontend

- unit tests for definition parsing, normalization, and validation;
- Event Output editor tests for schema and persistence modes;
- component tests for Tool properties and dialogs;
- integration tests for API error and optimistic-lock flows;
- end-to-end tests for project, labeling, training, Workflow, and deployment.

### AI Service

- repository and use-case unit tests;
- authorization table tests;
- migration tests;
- API contract tests;
- concurrent job, draft, and deployment tests.
- Event schema validation, duplicate ingestion, retention, and `none` payload-erasure tests.

### AI Worker

- dataset fixture tests;
- bounding-box and polygon conversion tests;
- zero-label and invalid-split failure tests;
- metrics extraction tests;
- artifact upload and cancellation tests.

### Edge Agent

- runtime hash and checksum tests;
- installation failure and recovery tests;
- desired-state reconciliation tests;
- multi-deployment isolation tests;
- Camera binding and reconnect tests;
- process supervision and cleanup tests.
- Event envelope, retry, acknowledgement, offline-spool, and overflow-policy tests.

### System

- complete data-to-model-to-deployment test;
- offline Edge recovery;
- worker restart during training;
- service restart during WebSocket use;
- package revocation;
- rollback and disaster recovery.

## 12. Security Baseline

- JWT for users;
- per-device token for Edge Agent;
- service token for workers and internal routes;
- least-privilege authorization;
- secret vault references only;
- signed artifacts and checksums;
- package allowlist and locked dependencies;
- sandboxed Workflow execution;
- no arbitrary shell or package URLs;
- SSRF protection;
- filesystem traversal protection;
- parameterized SQL;
- structured secret-redacted logs;
- audit trail for privileged and deployment actions.

## 13. Observability Baseline

Every service and runtime should emit:

- structured timestamped logs;
- request or correlation ID;
- project, job, Workflow, deployment, Edge, node, and block IDs where applicable;
- health, readiness, and version;
- operation duration;
- stable error code;
- redacted error message;
- core resource metrics.

## 14. Known Risks

### Legacy Frontend Complexity

Risk:

- large legacy pages and mixed responsibilities slow safe changes.

Mitigation:

- incremental feature extraction;
- no unrelated rewrites;
- build after structural changes;
- add tests around extracted behavior.

### Workflow Sandbox

Risk:

- user Python can access system resources or secrets.

Mitigation:

- non-root isolated process or container;
- capability-based Tools;
- resource, filesystem, network, and process restrictions;
- no runtime package installation from code.

### Edge Connectivity

Risk:

- factories have intermittent or isolated networks.

Mitigation:

- desired-state reconciliation;
- local persistence;
- offline runtime bundles;
- retry with backoff;
- idempotent operations.

### Package Supply Chain

Risk:

- dependency compromise, conflict, or platform incompatibility.

Mitigation:

- admin registry;
- exact locks and hashes;
- vulnerability scanning;
- signed wheel bundles;
- architecture-specific artifacts.

### Data and Model Quality

Risk:

- small, imbalanced, or invalid datasets produce misleading models.

Mitigation:

- dataset validation;
- class distribution and annotation review;
- immutable snapshots;
- reproducibility metadata;
- approval gates.

## 15. Completed Work Summary

Completed by 2026-07-27:

- workspace consolidation and platform instruction files;
- frontend/backend separation for AI APIs;
- Project-first navigation;
- User and Administration menu separation;
- Pull Installer AI removed from navigation;
- AI Mimic Diagram removed;
- dataset and labeling performance improvements;
- in-canvas box deletion and image-to-labeling navigation;
- training, testing, model versions, metrics history, and realtime graph;
- job-specific prediction annotations;
- auto-label API flow;
- worker dataset and model-size fixes;
- Workflow backend endpoints and frontend API client;
- Workflow editor, notebook, Tool nodes, Packages, Camera, and deployment UI;
- Python package admin registry and settings UI;
- Edge Runtime Manager foundation;
- initial Workflow clean-code refactor;
- backend static Tool Registry (initially nine tool manifests) with generic frontend palette/snippet consumption, ahead of where Phase 5 status previously indicated (metadata only, no runtime execution yet).

Completed on 2026-07-28:

- added an idempotent local-development seed containing one active mock project, five online Edge devices, and five connected cameras per Edge (25 cameras total);
- wired the seed into the local PostgreSQL Compose initialization and documented how to apply it to an existing local database;
- verified Docker Compose configuration rendering and SQL/diff structure; live database execution was not available because the Docker socket was inaccessible in the current environment.
- replaced the admin-facing Mimic AI SCADA route with `/index/monitoring`, titled Project & Edge Monitoring, and connected it to the authenticated `/v1/admin/edges` fleet endpoint;
- added automatic Project → Edge → Camera graph generation, draggable persisted layout, resizable project Zone panels, refresh/error/loading states, controls, and a minimap. The obsolete `/index/scada-ai` page and its factory-map view were removed; the training editor now renders its run preview locally without importing the removed page.
- fixed the camera soft-delete schema contract used by fleet monitoring by adding `cameras.deleted_at`, its matching Go domain field, and an active-camera index; local mock camera seeding now restores soft-deleted mock cameras on rerun.
- changed the generated monitoring topology to a vertical single-line layout (`Project Server → Hardware chain → Edge → Cameras`), placing each Edge's cameras below it; admins can add/remove persisted Switch, Hub, UPS, Access Point, and Gateway accessories between the server and Edge layer.
- superseded the generated topology after design review with a full-screen manual Big Picture editor: admins draw Project zones, infrastructure assets, and connections freely, then map Zone/Edge/Camera nodes to live backend resources; Edit and Monitor modes separate layout authoring from status viewing.
- exposed each Edge's stable `project_key` in the admin fleet contract and added an Edge-node context menu that navigates directly from Monitoring to the mapped Project.
- defined the Phase 13 Event-to-Dashboard architecture, delivery slices, cross-service contract boundaries, retention modes, and first vertical slice.
- added the `EventEnvelope v1` domain contract and Event Output Tool manifest with `none`/`full_payload` persistence configuration.
- added a dedicated Event Output property editor plus matching frontend and AI Service validation for event type, schema version, object payload schema, persistence mode, and retention.
- verified the Event backend contract and validation with `go test ./internal/handler/http ./internal/domain`; targeted TypeScript checking reports no remaining error in the new Event editor, while existing Workflow registry/editor typing issues remain.
- added migration `020_workflow_events.sql`, project/time and event-type indexes, optional retained payload, and expiry metadata.
- added Edge-token-authenticated `POST /v1/edge/events` ingestion with a 1 MiB envelope limit, published-contract enforcement, payload schema checks, five-minute future clock-skew protection, and idempotent acknowledgement by `event_id`.
- added JWT/project-authorized `GET /v1/projects/{project_key}/events` history with filtering and pagination, plus a typed frontend API client.
- applied migration 020 to the local PostgreSQL database, rebuilt the local AI Service, and verified healthy service startup, OpenAPI registration, and the live `workflow_events` schema.
- verified the full AI Service with `go test ./...`; Event ingestion tests cover `none`, `full_payload`, duplicate delivery, and invalid payload type. Frontend TypeScript now has no Event/Workflow Tool errors; three unrelated pre-existing errors remain in marker status, release chart formatting, and the training SCADA node icon.
- added Edge Runtime `tools.event.emit(tool_key, payload)` and `configure_workflow()` binding so Event identity and configuration come from the published node plus immutable deployment context rather than user-authored envelope fields.
- added an atomic, permission-restricted filesystem Event spool shared between Python Workflow processes and the Go Edge Agent, with configurable item/byte limits and reject-new overflow behavior.
- added Go Agent Event delivery using the per-device bearer token, persisted exponential retry state, acknowledgement deletion, duplicate-ack handling, and payload-free logging/permanent-rejection cleanup.
- exposed payload-free Event delivery health in the local Edge status API, including spool depth/bytes, retrying count, oldest Event time, last acknowledgement, and delivery error.
- verified Edge delivery with `go test ./...`, `go vet ./...`, a standalone Edge Agent build, and four Python Event Tool tests covering envelope creation, published node binding, invalid payloads, and spool capacity.

## 16. Plan Maintenance

After each verified task:

1. update the relevant Phase status;
2. move delivered items from Remaining to Completed;
3. record verification;
4. document limitations or follow-up work;
5. update `Last updated`;
6. preserve superseded decisions rather than silently deleting them.
