# TIANYAN Frontend - Project Plan

Last updated: 2026-07-29

## Status Values

- `Planned`
- `In Progress`
- `Blocked`
- `Completed`
- `Superseded`

## Architecture Direction

Status: `In Progress`

- Frontend and backend are separate applications.
- AI operations use the external AI Service through the configured gateway.
- Do not add Next.js internal API routes for AI Service operations.
- New frontend work follows the clean architecture rules in `CLAUDE.md`.
- User and admin navigation share one permission-aware menu registry.
- Workflow definitions are reusable; published versions are immutable.
- One Edge may run multiple Workflow deployments.
- One Workflow deployment targets exactly one Edge.
- Backend resolves and locks Python dependencies.
- Edge Agent installs and runs isolated Python runtimes.

## Active Work

### Workflow Builder

Status: `In Progress`

Delivered:

- Workflow list, create, draft save, validation, and publishing.
- React Flow canvas with stable tool-node keys.
- Colab-style Python code blocks.
- Connected tool functions.
- Tool property modal.
- Camera node with Edge Camera and Direct RTSP modes.
- Edge and camera selection from heartbeat-backed device data.
- Python package selection and dependency resolution.
- Deployment dialog with Workflow version, Edge, and camera bindings.
- Typed Workflow API client.
- Initial Workflow clean-code refactor into domain types, definition parsing, node renderers, Camera fields, and deployment dialog.

Next:

- Continue extracting package, notebook, and editor orchestration from the main Workflow component.
- Define and implement the remaining tool-specific property components.
- Connect interactive Workflow sessions and block execution when the runtime backend is ready.
- Add deployment monitoring and lifecycle controls.
- Add focused tests for definition migration, Camera validation, bindings, and API error handling.

### Workflow Tool Nodes Roadmap

Status: `Planned`

Goal:

- Provide reusable, typed Tool nodes that expose capabilities to Python code blocks.
- Keep every Tool implementation isolated from the main Workflow editor.
- Use Tool Registry manifests as the source of function signatures, snippets, configuration schema, and package dependencies.

#### Required Foundation

Status: `Planned`

Implementation order:

1. Create `components/workflow/tools/ToolRegistry.ts`.
2. Define a typed `ToolDefinition` contract.
3. Move Tool-specific validation out of `WorkflowTab.tsx`.
4. Add a Tool property-component registry keyed by `tool.type`.
5. Add a Tool config migration and normalization registry.
6. Add shared secret-binding fields that store secret references only.
7. Add shared connection-status and configuration-completeness indicators.
8. Add tests for stable `nodeKey`, duplicate instances, config migration, validation, and snippet insertion.

Target structure:

```text
components/workflow/tools/
  ToolRegistry.ts
  ToolPropertiesDialog.tsx
  shared/
    SecretBindingField.tsx
    ConnectionStatus.tsx
    GenericSchemaFields.tsx
  camera/
  variables/
  logs/
  timer/
  http/
  mqtt/
  storage/
  database/
  model/
  other/
```

Every Tool definition must provide:

```text
type
displayName
defaultConfig
normalizeConfig
validateConfig
PropertiesComponent
deploymentBindings
```

Acceptance criteria:

- Adding another Tool does not add a new Tool-type conditional to `WorkflowTab.tsx`.
- Tool configs are serializable and versioned.
- Tool validation returns field-level errors.
- Secrets are represented by binding keys, never plaintext values.
- Multiple instances of the same Tool work independently.
- Connected functions always use the node's stable `nodeKey`.

#### 1. Variables Tool

Status: `Planned`

Purpose:

- Define Workflow parameters and values shared between Python blocks.

Configuration:

- variable name;
- data type: string, integer, number, boolean, JSON;
- default value;
- required flag;
- deployment-overridable flag;
- optional description.

Functions:

- `get(name)`;
- `set(name, value)` for session-local mutable values;
- `exists(name)`.

Rules:

- Variable names must be unique within a Workflow.
- Published defaults are immutable.
- Deployment overrides go through `parameter_values`.
- Secret values must use secret bindings instead of Variables.

Acceptance criteria:

- Type-aware editor and validation.
- Generated snippets reference the Variables node key.
- Deployment UI displays required overridable variables.

#### 2. Logs Tool

Status: `Planned`

Purpose:

- Emit structured runtime logs from Workflow code.

Configuration:

- minimum log level;
- component/source name;
- structured context defaults;
- optional local retention policy controlled by runtime policy.

Functions:

- `debug(message, fields)`;
- `info(message, fields)`;
- `warning(message, fields)`;
- `error(message, fields)`.

Rules:

- Never log tokens, passwords, secret bindings, or credential-bearing RTSP URLs.
- Runtime attaches Workflow, deployment, Edge, block, and node identifiers.
- Log transport and retention are controlled by Backend/Edge policy.

Acceptance criteria:

- Structured JSON-safe fields.
- Level filtering.
- Secret redaction.
- Logs can be correlated to one Workflow execution.

#### 3. Timer Tool

Status: `Planned`

Purpose:

- Trigger or pace Workflow execution.

Configuration:

- mode: interval, cron, delay, or manual;
- interval and unit;
- cron expression and timezone;
- run-on-start flag;
- overlap policy: skip, queue, or replace;
- timeout.

Functions:

- `sleep(seconds)`;
- `now()`;
- `elapsed(key)`;
- `reset(key)`.

Rules:

- Scheduling belongs to the Workflow runtime, not the browser.
- Publish validation checks cron syntax and minimum interval.
- Edge Agent enforces overlap and timeout policy.

Acceptance criteria:

- Timezone is explicit.
- Invalid or unsafe schedules are rejected before publish.
- Runtime restart behavior is deterministic.

#### 4. HTTP Tool

Status: `Planned`

Purpose:

- Call approved HTTP services from Workflow code.

Configuration:

- base URL;
- allowed methods;
- timeout;
- retry count and backoff;
- default headers excluding secrets;
- TLS verification policy controlled by Admin;
- authentication secret bindings.

Functions:

- `get(path, params)`;
- `post(path, body)`;
- `put(path, body)`;
- `delete(path)`;
- generic `request(method, path, options)`.

Rules:

- Prevent arbitrary access to blocked networks and metadata endpoints.
- Encode query and path values.
- Apply response-size and timeout limits.
- Credentials use secret bindings.

Acceptance criteria:

- URL validation and allowlist support.
- Retry only safe/idempotent requests unless explicitly configured.
- Response exposes status, headers, and parsed body safely.
- Errors do not leak credentials.

#### 5. MQTT Tool

Status: `Planned`

Purpose:

- Publish and subscribe to factory messaging topics.

Configuration:

- broker host and port;
- TLS mode;
- client ID template;
- username/password or certificate secret bindings;
- QoS;
- retain flag;
- keepalive;
- reconnect policy;
- allowed publish and subscribe topic patterns.

Functions:

- `publish(topic, payload, qos, retain)`;
- `subscribe(topic, timeout)`;
- `read_latest(topic)`;
- `is_connected()`.

Rules:

- Credentials never enter Workflow JSON.
- Topic allowlists are validated before publish.
- Edge runtime owns connection pooling and reconnect behavior.
- Multiple MQTT nodes remain isolated by node key.

Acceptance criteria:

- Supports QoS 0, 1, and 2 where the runtime permits.
- JSON, text, and byte payload modes.
- Clear disconnected and timeout errors.
- Backend Tool manifest declares the approved MQTT Python dependency.

#### 6. Storage Tool

Status: `Planned`

Purpose:

- Read and write Workflow artifacts without unrestricted filesystem access.

Configuration:

- storage mode: Workflow workspace, Edge local cache, or object storage;
- logical namespace;
- size quota;
- retention policy;
- object-storage secret binding when required.

Functions:

- `read(key)`;
- `write(key, data)`;
- `exists(key)`;
- `list(prefix)`;
- `delete(key)` when policy allows;
- `save_image(key, frame)`.

Rules:

- Keys are logical paths, not host filesystem paths.
- Reject traversal and absolute paths.
- Enforce per-deployment quota.
- Destructive operations require explicit Tool permission.

Acceptance criteria:

- Runtime sandbox cannot escape its assigned storage root.
- Object metadata includes Workflow and deployment ownership.
- Large values stream instead of loading completely into memory.

#### 7. Database Tool

Status: `Planned`

Purpose:

- Execute controlled database operations.

Configuration:

- database type from an approved list;
- connection secret binding;
- default schema/database;
- connection timeout;
- pool size;
- operation mode: read-only or read-write;
- allowed statements or stored procedures.

Functions:

- `query(sql, params)`;
- `execute(sql, params)`;
- `call(procedure, params)`;
- transaction helpers when enabled.

Rules:

- Parameterized queries are mandatory.
- Credentials use secret bindings.
- Read-only mode is the default.
- Query timeout and row limits are mandatory.
- Admin policy controls available drivers and write access.

Acceptance criteria:

- No string interpolation of user values into SQL.
- Result rows use JSON-safe types.
- Connection errors are sanitized.
- Runtime packages come from the Admin Package Registry.

#### 8. Model Tool

Status: `Planned`

Purpose:

- Run a selected published AI model inside Workflow code.

Configuration:

- model binding mode: deployment-selected or fixed version;
- model version reference when fixed;
- execution provider: automatic, CPU, CUDA, TensorRT, or OpenVINO as supported;
- confidence and IoU thresholds;
- input size;
- class filter;
- batch size.

Functions:

- `predict(image)`;
- `predict_batch(images)`;
- `get_classes()`;
- `get_model_info()`.

Rules:

- Default to deployment-selected model for reusable Workflow versions.
- Backend validates model ownership and compatibility with Project task type.
- Edge validates hardware/provider compatibility before starting.
- Model artifacts are verified by checksum.

Acceptance criteria:

- Input and output types are documented and stable.
- Detection output uses one canonical bounding-box convention.
- Model loading is cached per deployment/runtime.
- Errors distinguish missing artifact, incompatible provider, and invalid input.

#### 9. Other / Custom Tool

Status: `Planned`

Purpose:

- Provide an extension point for approved Tool plugins not covered by built-in types.

Initial scope:

- Admin-registered Tool manifests only.
- No arbitrary shell commands.
- No user-uploaded executable code in the first release.
- Configuration rendered from validated JSON Schema.
- Functions and snippets supplied by the Tool Registry.

Rules:

- Custom Tools require an Admin allowlist.
- Runtime adapter version and package dependencies are locked at publish time.
- Tool permissions explicitly declare network, storage, device, and secret access.
- Unknown Tool types fail validation instead of silently using a generic runtime.

Acceptance criteria:

- Generic property form supports the approved JSON Schema subset.
- Unsupported schema features produce a clear Admin-facing error.
- Runtime refuses missing or incompatible adapters.
- Audit records identify Tool type and version.

#### Tool Implementation Sequence

Status: `Planned`

Planned order:

1. Tool Registry foundation and generic property dialog.
2. Variables.
3. Logs.
4. Timer.
5. HTTP.
6. MQTT.
7. Storage.
8. Database.
9. Model.
10. Other / Custom Tool.

Rationale:

- Variables, Logs, and Timer establish runtime primitives with low external dependency risk.
- HTTP and MQTT establish network and secret-binding patterns.
- Storage and Database add persistence and stricter security constraints.
- Model depends on deployment, model artifacts, hardware capability, and Edge runtime.
- Custom Tool is last because it depends on stable permission, adapter, package, and validation contracts.

#### Backend Requirements for Remaining Tools

Status: `Planned`

- Tool manifests include config schema, functions, snippets, runtime adapter version, permissions, and package dependencies.
- Workflow validation resolves Tool instance configuration by stable node key.
- Secret-binding API and deployment secret resolution.
- Deployment parameter schema derived from Workflow version.
- Admin policies for HTTP destinations, MQTT brokers/topics, database drivers, storage quotas, and custom Tools.
- Runtime session and deployment execution events include node and block identifiers.
- Tool-specific validation errors include `node_id`, `field`, `code`, and `message`.

#### Edge Runtime Requirements for Remaining Tools

Status: `Planned`

- Runtime adapter registry keyed by Tool type and adapter version.
- Capability checks before deployment start.
- Isolated network, filesystem, process, and device permissions.
- Secret injection that does not expose raw values to logs or persisted Workflow JSON.
- Connection lifecycle management for Camera, HTTP, MQTT, Storage, Database, and Model.
- Resource limits and cancellation propagated to Tool operations.
- Structured Tool errors returned to Workflow execution events.

### Edge Runtime

Status: `In Progress`

Delivered:

- Runtime Manager foundation.
- Isolated virtual environments keyed by runtime hash.
- Requirements checksum verification.
- Locked package installation and runtime reuse.
- Runtime capabilities in heartbeat.

Next:

- Connect runtime installation polling to the finalized backend contract.
- Report installation progress, completion, and failure.
- Execute deployed Workflow versions using the selected runtime.
- Add resource limits, lifecycle management, and cleanup policy.

### Admin Package Registry

Status: `Completed`

Completed on: 2026-07-27

Delivered:

- System-admin navigation entry.
- Package list, search, create, update, allow/disable, and delete.
- Global package settings.
- System-admin route protection.

Verification:

- TypeScript passed.
- Production build passed.

## Completed Direction Changes

### Combined AI Platform Workspace

Status: `Completed`

Completed on: 2026-07-27

- Grouped frontend, backend, GPU worker, and Edge Agent source under `Projects/AI_PLATFORM`.
- Preserved all original repositories.
- Excluded generated dependencies, caches, build outputs, binaries, archives, artifacts, and runtime logs.
- Added an AI Platform workspace manifest describing project responsibilities and boundaries.

### Navigation and Access

Status: `Completed`

Completed on: 2026-07-27

- Dashboard removed.
- Project promoted as the primary workspace.
- Factory Mapping and Mimic AI Scada moved to Administration.
- AI Mimic Diagram removed from Project.
- Pull Installer AI removed from navigation without deleting its route.
- Administration pages are restricted to system administrators.

### Workflow API Integration

Status: `Completed`

Completed on: 2026-07-27

- Workflow, tools, versions, runtime, packages, sessions, installations, and deployments have typed API methods.
- Workflow editor uses the shared API client.
- Publish request follows the backend contract.
- JWT and refresh behavior are centralized through `aiFetch`.

### Legacy Backend Host Removal

Status: `Completed`

Completed on: 2026-07-29

- Removed every source reference to the retired legacy backend host.
- Updated legacy Training, Store Model, and SCADA service defaults to `192.168.89.15`.
- Changed the frontend server's default bind address to `0.0.0.0` instead of treating a backend host as a local interface.
- Updated bundled SCADA definitions to use `192.168.89.15`.

Verification:

- Repository search confirms no remaining references to the retired host outside generated dependencies.
- TypeScript reached only the two documented pre-existing errors in `useMarkerStatus.ts` and the Release chart formatter.

## Working Process

Status: `Completed`

Completed on: 2026-07-27

- `CLAUDE.md` defines clean architecture and Definition of Done.
- `rule.md` requires reading this plan before implementation.
- Every completed task must update this plan with outcome and verification.
