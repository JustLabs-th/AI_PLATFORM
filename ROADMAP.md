# Roadmap

This roadmap is limited to work supported by the implementation, current status, and the
2026-09-09 QC audit.

## P0 — blocking / critical

### Close credential and storage exposure paths

- Subsystem: AI Service, AI Worker, deploy/MinIO.
- Objective: remove literal/default production credentials, require verified Worker TLS, and make
  object storage private with controlled downloads.
- Dependencies: deployment secret inventory, certificate trust, object-access migration plan.
- Expected outcome: forged/default credentials and anonymous artifact access are no longer viable.
- Status (2026-09-10): operationally closed. AI Service and Worker run `1.10.9-critical-qc`;
  JWT/service/S3/database credentials are rotated after backups; the trusted HTTPS object origin is
  live; Worker and Edge TLS checks pass; anonymous object access is denied; and signed package
  downloads pass through the gateway.

### Stabilize and qualify the GigE inference runtime

- Subsystem: Edge Agent and native DeepStream/MVS runtime.
- Objective: run a reproducible 30–60 minute minimum soak with preview alternately on/off, capture
  GPU/native diagnostics on failure, and eliminate the prior CUDA/VisualTracker crash signature.
- Dependencies: compatible Jetson, MVS camera, deployed matching binaries, known Workflow/model.
- Expected outcome: stable inference with bounded CPU/GPU/disk use and documented pass/fail evidence.

### Reconcile and package the current working tree

- Subsystem: all components and release tooling.
- Objective: review the committed cross-component changes, remove/gate diagnostics, synchronize source and
  manifest versions, run the complete validation matrix, and create an immutable release candidate.
- Dependencies: P0 security fixes that must precede release; Jetson build access.
- Expected outcome: a traceable commit/tag with matching artifacts and no ambiguity about deployed code.

## P1 — important next work

### Fix Live AI Monitor overlay identity and readability

- Subsystem: frontend Live AI Monitor.
- Objective: give every rendered detection a collision-free key when tracking is disabled, constrain
  labels within the video, and reduce unreadable overlaps.
- Dependencies: stable overlay payload and representative multi-object stream.
- Expected outcome: every current-frame box renders predictably without React-key collisions.

### Complete GigE evidence recovery and exact-frame capture

- Subsystem: native runtime, Go supervisor, Event/evidence delivery.
- Objective: provide the GigE shared feed to the snapshot/evidence path and emit structured native
  branch-health status so the supervisor can rebuild a failed evidence branch.
- Dependencies: stable single-ingest runtime and an agreed exact-frame contract.
- Expected outcome: requested still/crop/video evidence is captured once, correlated, and recovers
  without restarting the Edge Agent.

### Add per-zone class filtering

- Subsystem: Workflow definition/editor, manifest, native zone probe.
- Objective: let authors choose which model classes can trigger each zone while preserving existing
  workflows' semantics.
- Dependencies: versioned schema/default and backward-compatibility tests.
- Expected outcome: multi-class deployments avoid unintended Event/evidence volume.

### Implement and validate OCR sequence post-processing

- Subsystem: Workflow metadata logic and UI/code generation.
- Objective: sort character detections using explicit line/reading-order rules, apply confidence and
  duplicate suppression, and emit the assembled text.
- Dependencies: representative labeled frames, class-name metadata, agreed orientation/line rules.
- Expected outcome: deterministic OCR strings with tests for missing, duplicate, and multi-line text.

### Repair high-risk API boundaries

- Subsystem: AI Service/frontend.
- Objective: add login protection, strict route authentication, safe streaming-token transport,
  trusted-origin checks, multipart limits, and transactional/concurrency-safe writes.
- Dependencies: gateway/proxy trust configuration and auth compatibility plan.
- Expected outcome: QC high findings are closed without breaking Worker/Edge rolling compatibility.

## P2 — improvements

### Add migration execution and version tracking

- Subsystem: deploy and AI Service database.
- Objective: replace manual glob execution with an ordered, transactional, recorded migration flow.
- Dependencies: backup/rollback procedure and existing-database baseline.
- Expected outcome: repeatable upgrades that cannot silently reapply or skip migrations.

### Remove site-specific and duplicated configuration

- Subsystem: frontend, deploy, environment examples.
- Objective: centralize gateway/runtime configuration, remove hardcoded IP defaults, align environment
  variable names, and vendor API-doc assets needed offline.
- Dependencies: documented environment inventory.
- Expected outcome: fresh deployments need explicit configuration and work without internet/CDN access.

### Improve model-threshold calibration

- Subsystem: model validation and Workflow deployment UI.
- Objective: measure precision/recall for small OCR characters and expose defensible confidence/IoU/
  input-size guidance instead of relying on one live scene.
- Dependencies: validation dataset and stable preprocessing.
- Expected outcome: fewer false positives without suppressing valid characters.

### Qualify multi-camera capacity

- Subsystem: Edge runtime and operations.
- Objective: benchmark the requested 10-camera, 720p, 10–15 FPS, YOLO-nano workload using the soak
  tools and record GPU/CPU/RAM/network/disk limits.
- Dependencies: stable one-camera runtime and representative cameras/models.
- Expected outcome: a supported capacity envelope and overload behavior, not an assumed camera count.

## P3 — optional / future

### Improve release and operational observability

- Subsystem: all deployables.
- Objective: expose consistent build/version/checksum information and structured runtime health for
  support without logging secrets.
- Dependencies: release-manifest cleanup.
- Expected outcome: operators can correlate UI, API, Worker, Edge, and native artifacts quickly.

### Refresh operator documentation

- Subsystem: docs and Edge console.
- Objective: rewrite the stale/encoding-damaged GigE checkpoint and consolidate install, certificate,
  troubleshooting, and recovery steps.
- Dependencies: stable post-P1 camera behavior.
- Expected outcome: a new operator can configure and diagnose an Edge without historical chat context.
