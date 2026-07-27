# PMIS SMART AI SRT - Engineering Guide

## Purpose

This workspace contains the PMIS SMART AI platform repositories:

- `PMIS-SMART-AI-SRT`: Next.js frontend;
- `ai-service`: backend API and workflow control plane;
- `ai-worker`: GPU training and prediction worker;
- `edge-agent`: Edge device agent and workflow runtime.

Repository-specific build files and local instructions take precedence within their own project when they are more specific than this workspace guide.

All new work and refactoring must prioritize clean architecture, clear ownership, and maintainability. A feature is not complete merely because it renders or compiles.

## Required Project Files

Before starting implementation:

1. Read `rule.md`.
2. Read `plan.md`.
3. Follow the active project direction and update `plan.md` after completing verified work.

`rule.md` defines the required planning workflow. `plan.md` is the source of truth for current status, completed work, and next steps.

## System Boundaries

- Frontend and backend are separate applications.
- The AI backend is reached through the configured gateway. The current environment uses `192.168.89.15`; do not remove or replace this address unless explicitly requested.
- Do not add Next.js internal API routes for AI-service operations.
- Browser requests to the AI backend must use the shared authenticated client in `PMIS-SMART-AI-SRT/lib/aiAuth.ts`.
- Domain-specific frontend API paths, payloads, response unwrapping, and types belong in a dedicated API module such as `PMIS-SMART-AI-SRT/lib/workflowApi.ts`.
- UI components must not construct authorization headers or implement token refresh.
- WebSocket authentication from a browser uses the JWT query parameter when custom headers are unavailable.
- Edge credentials and service tokens must never be exposed to browser code.

## Architecture Rules

Dependencies must point inward:

```text
Page / route
    -> Feature container or hook
    -> Domain components and use cases
    -> Typed API client
    -> aiFetch / external backend
```

The reverse direction is not allowed. API clients must not import UI components, and domain utilities must not depend on page components.

### Pages

Files under `app/**/page.tsx` should compose features, read route parameters, and handle page-level layout only.

Do not place large business workflows, API DTO conversion, reusable editors, or tool-specific forms directly in a page.

### Feature Containers and Hooks

Feature containers coordinate state and user actions. Extract reusable or independently changing behavior into hooks.

Examples:

```text
hooks/
  useWorkflowEditor.ts
  useWorkflowPackages.ts
  useWorkflowDeployment.ts
```

A hook should own one coherent behavior. Avoid a single hook containing an entire page.

### Components

- One component should have one primary responsibility.
- Tool-specific behavior belongs in a tool-specific component.
- Dialogs with meaningful state or validation belong in their own files.
- React Flow node renderers belong outside the editor container.
- Prefer explicit typed props over passing a large untyped state object.
- Keep presentation components unaware of API paths.

As a review signal, consider extracting a file when it exceeds roughly 300 lines or a component exceeds roughly 150 lines. These are prompts for design review, not permission to split code arbitrarily.

### Domain Types

- Define each domain type once in the owning feature or API module.
- Do not duplicate backend DTO interfaces across pages.
- Avoid `any`. Use `unknown` at untrusted boundaries and narrow it explicitly.
- Keep API DTOs distinct from UI state when their shapes or lifecycles differ.
- Validate and normalize external JSON before it reaches rendering logic.

### API Layer

Every backend feature must have a typed API module.

The API module owns:

- endpoint paths;
- HTTP methods;
- request and response DTOs;
- response-envelope unwrapping;
- standardized error conversion;
- path and query encoding.

Components own:

- loading and empty states;
- user confirmation;
- success/error presentation;
- view-specific state.

Do not duplicate fetch wrappers inside individual components.

## Workflow Feature

Frontend Workflow code belongs under:

```text
PMIS-SMART-AI-SRT/components/workflow/
  types.ts
  definition.ts
  WorkflowNodes.tsx
  CameraPropertiesFields.tsx
  WorkflowDeployDialog.tsx
  tools/
  notebook/
  packages/
  deployment/
```

Workflow frontend API operations belong in `PMIS-SMART-AI-SRT/lib/workflowApi.ts`.

### Workflow Definition

- A draft is editable and uses optimistic locking through `updated_at`.
- A published version is immutable.
- Runtime packages are stored under `definition.runtime`.
- Published runtime dependencies are resolved and locked by the backend.
- Definition parsing and migration must be centralized in `PMIS-SMART-AI-SRT/components/workflow/definition.ts`.
- Do not read raw `draft_json` throughout UI components.

### Tool Nodes

- Every tool node is an instance with a stable, unique `nodeKey`.
- Friendly names may change; `nodeKey` must remain stable.
- Each tool type owns its property editor and validation.
- Connected Python snippets must reference the stable node key.
- Do not add a growing chain of tool-type conditionals to the main Workflow editor.
- New tools should be registered through a typed mapping or tool component registry.

### Camera Nodes

- Camera supports `edge_camera` and `direct_rtsp`.
- Edge camera lists come from the selected Edge's latest heartbeat data.
- One deployment targets exactly one Edge.
- One Edge may run multiple workflow deployments.
- Camera credentials must use secret bindings and must not be stored in source code.
- Never display or persist plaintext credentials in the workflow draft.

### Packages

- Users select only packages allowed by the admin registry.
- Admin package management is separate from workflow package selection.
- The frontend never runs `pip install`.
- Backend resolves and locks dependencies.
- Edge Agent installs the locked runtime in an isolated environment.

## Authorization

- Menu visibility is not authorization.
- Admin pages must use `ProtectedRoute requireSystemAdmin`.
- Backend authorization remains mandatory for every protected endpoint.
- System-admin menu items use `access: "system_admin"` in the shared navigation registry.
- User and admin navigation use the same registry and sidebar implementation.

## State and Side Effects

- Keep server state, editor state, and transient dialog state separate.
- Do not mutate React state objects in place.
- Effects must have stable dependencies and cleanup timers, listeners, sockets, and aborted requests.
- Avoid storing derived values in state when they can be computed with `useMemo`.
- Do not silently swallow operational errors. Show an actionable message or intentionally log a documented non-critical failure.
- Prevent stale optimistic-lock timestamps after backend mutations.

## Naming and Style

- Use domain terms consistently: `workflow`, `version`, `deployment`, `runtime`, `edge`, `camera binding`.
- Use descriptive names instead of abbreviations.
- Boolean names should read as predicates: `isLoading`, `hasRuntime`, `canDeploy`.
- Comments should explain constraints or intent, not restate the code.
- New UI text should be valid UTF-8. Do not introduce mojibake.
- Do not mix unrelated cleanup into a scoped change.

## Security

- Never commit passwords, JWTs, refresh tokens, Edge tokens, service tokens, or camera credentials.
- Do not log tokens or complete RTSP URLs containing credentials.
- Do not accept arbitrary package URLs, shell fragments, or installation commands in frontend forms.
- Encode all URL path and query values.
- Treat backend JSON and workflow definitions as untrusted input.

## Verification

For every meaningful change:

1. Run `npx tsc --noEmit`.
2. Run `npm run build` for page, routing, dependency, or production-impacting changes.
3. Exercise the changed user flow when a runnable environment is available.
4. Verify error, loading, empty, and unauthorized states.
5. Preserve unrelated user changes in a dirty worktree.

Do not claim completion when required checks fail. Report pre-existing warnings separately from errors introduced by the change.

## Definition of Done

A change is complete only when:

- behavior matches the backend contract;
- responsibilities are in the correct architectural layer;
- types are explicit at boundaries;
- authentication and authorization are preserved;
- loading and failure states are handled;
- no secrets are exposed;
- TypeScript passes;
- the production build passes when relevant;
- the structure remains suitable for the next feature without enlarging an unrelated component.

## Development Commands

```bash
cd PMIS-SMART-AI-SRT
npm run dev
npx tsc --noEmit
npm run build
npm start
```
