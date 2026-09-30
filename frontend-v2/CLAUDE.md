# TIANYAN Frontend v2 - Engineering Guide

@AGENTS.md

## Purpose

This is **the production frontend** of the platform (Tailwind CSS 4 + daisyUI), tracked as
**Phase 14** in the workspace `plan.md`. It replaced the MUI `frontend/` at the 2026-09-17 cutover
(gateway `upstream frontend` → `192.168.100.6:3002`, container `ai-frontend-v2`); `frontend/` was
deleted from the repository on 2026-09-30 and survives only in git history. Deploy with
`deploy/deploy.ps1 -Component frontend` (see `deploy/README.md`).

Stack: Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4, daisyUI 5.

## Required Project Files

Before starting implementation:

1. Read the workspace `../rule.md`.
2. Read `../plan.md`, specifically Phase 14 and its current "Left" list.
3. Follow the active scope and update `plan.md` Phase 14 after completing verified work.

## System Boundaries

This guide is the only frontend guide; the rules below are authoritative:

- Frontend and backend are separate applications.
- The AI backend is reached through the configured gateway; do not hardcode or replace that
  endpoint unless explicitly requested (see workspace `CLAUDE.md` § System Boundaries).
- Do not add Next.js internal API routes for AI-service operations.
- Browser requests to the AI backend must go through the shared authenticated client
  `lib/aiAuth.ts` (session storage, refresh-token rotation, the concurrent-refresh dedupe — built
  to fix real races). No component calls the AI backend directly.
- Domain-specific API paths, payloads, response unwrapping, and types belong in a dedicated API
  module (e.g. `lib/workflowApi.ts`), never inlined in components.
- UI components must not construct authorization headers or implement token refresh.
- WebSocket authentication from a browser uses the JWT query parameter when custom headers are
  unavailable — see `ai-service/pkg/middleware/auth.go` for what the backend accepts.
- Edge credentials and service tokens must never be exposed to browser code.

## Architecture Rules

Dependencies must point inward:

```text
Page / route
    -> Feature container or hook
    -> Domain components and use cases
    -> Typed API client
    -> aiFetch-equivalent / external backend
```

The reverse direction is not allowed. API clients must not import UI components; domain utilities
must not depend on page components. As a review signal, consider extracting a file above roughly
300 lines or a component above roughly 150 lines.

### Workflow tool nodes and secrets

- Each tool type with a rich editor has its own config component under
  `components/projects/workflow/editor/` (`CameraConfig`, `ModelConfig`, `EventConfig`,
  `HttpConfig`); everything else falls back to the schema-driven `GenericConfig`.
- Credentials in tool configs are `${KEY}` secret bindings only — never plaintext (the backend
  rejects plaintext RTSP credentials and `oauth_client_secret`). Values are entered per deployment in
  `DeployDialog`, held only while the dialog is open, sent once as `secret_bindings`, and never
  returned by the API (ADR 008). The `${KEY}` pattern in `lib/workflowEditor/secretBindings.ts` must
  match ai-service and the Edge exactly.

### Pages

`app/**/page.tsx` composes features, reads route parameters, and handles page-level layout only.
No business workflows, DTO conversion, or tool-specific forms directly in a page.

### Feature Containers and Hooks

Coordinate state and user actions in hooks; a hook owns one coherent behavior, not a whole page.

### Components

- One component, one primary responsibility.
- Prefer explicit typed props over a large untyped state object.
- Presentation components stay unaware of API paths.

### Domain Types

- Define each domain type once, in the owning feature or API module.
- Avoid `any`; use `unknown` at untrusted boundaries and narrow explicitly.
- Validate and normalize external JSON before it reaches rendering logic.

## Design System

`app/globals.css` defines two named daisyUI themes, toggled by `data-theme` on `<html>`:

- **`tianyan-dark`** (default) / **`tianyan-light`** — do not add a third theme without updating both;
  every color a component uses must resolve through a daisyUI/Tailwind theme token
  (`bg-base-100`, `text-base-content`, `btn-primary`, …), never a literal hex value. A literal that
  only looks right in one theme is the classic bug this structure exists to prevent.
- Palette (2026-09-10): a blue ramp — `#091540` / `#1B2CC1` / `#7692FF` / `#ABD2FA`. `primary` is
  the brand blue (`#1B2CC1` light, `#7692FF` dark). Older docs below say "cyan" — read as this blue.
- **`primary`** is reserved for interactive/brand elements. **`accent`** and
  **`warning`** both carry amber — they are semantically distinct (accent = brand emphasis, warning
  = actual warning state) but share a hue on purpose so they never visually compete with `primary`.
  Do not introduce a second brand accent color.
  Do not reuse `warning`'s amber for a plain accent chip — pick `accent` or `info` instead, so an
  operator scanning for real warnings never has to second-guess a color.
- **Fonts:** `font-sans` (Manrope) for UI text, `font-mono` (JetBrains Mono) for anything
  tabular/numeric — IDs, coordinates, metrics, timestamps. Use `font-mono` + `tabular-nums`
  wherever digits line up in a column (device tables, metric tiles).
- **Radii are tight** (`--radius-selector`/`--radius-field`: 0.375rem, `--radius-box`: 0.5rem) —
  an operator console, not a rounded consumer SaaS look. Don't override radius per-component.
- **Shared primitives (2026-09-15):** `components/ui/DataTable.tsx` (columns + rows + optional
  client-side pagination) and `components/ui/Dialog.tsx` (the native-`<dialog>`
  `modal`/`modal-box`/`modal-backdrop` shell every dialog in this app needs) exist now — use them
  for any new table or dialog rather than re-deriving the pagination math or the
  `showModal`/`close` ref-effect boilerplate per page. Retrofitted into Worker Monitor, Manage
  Member, Release's alarm log, and every admin dialog (Edge Registry, Manage Member, Python
  Package Registry) as the first real usage; older non-admin dialogs weren't touched. The Workflow
  React Flow canvas equivalent (Monitoring page) and Monaco integration remain page-specific, not
  shared primitives — a canvas editor's node/edge chrome doesn't generalize the same way a table or
  a form dialog does.

## Naming and Style

- Use domain terms consistently: `workflow`, `version`, `deployment`, `runtime`, `edge`,
  `camera binding` — same vocabulary as the backend.
- Boolean names read as predicates: `isLoading`, `hasRuntime`, `canDeploy`.
- New UI text must be valid UTF-8. Do not introduce mojibake.

## Security

- Never commit passwords, JWTs, refresh tokens, Edge tokens, service tokens, or camera credentials.
- Do not log tokens or complete RTSP URLs containing credentials.
- Do not accept arbitrary package URLs, shell fragments, or installation commands in frontend forms.
- Encode all URL path and query values.
- Treat backend JSON and workflow definitions as untrusted input.

## Verification

For every meaningful change:

1. Run `npx tsc --noEmit`. Note: a clean checkout fails this with `Cannot find name 'LayoutProps'`
   until `next build` (or `next dev`) has run once and generated `.next/types` — that is Next.js
   16's typed-routes codegen, not a real error. Run `npm run build` first if `tsc` fails only on
   `LayoutProps`.
2. Run `npm run build` for page, routing, dependency, or production-impacting changes.
3. Run `npm test` (Node test runner via `tsx`, `lib/**/*.test.ts`) when touching tested modules.
4. Exercise the changed user flow when a runnable environment is available.
5. Verify error, loading, empty, and unauthorized states.
6. Preserve unrelated user changes in a dirty worktree.

Do not claim completion when required checks fail. Report pre-existing warnings separately from
errors introduced by the change.

## Definition of Done

- behavior matches the backend contract;
- responsibilities are in the correct architectural layer;
- every color/spacing/radius comes from the design system, not a literal;
- both `tianyan-dark` and `tianyan-light` render correctly;
- types are explicit at boundaries;
- authentication and authorization are preserved (once the auth client exists);
- loading and failure states are handled;
- no secrets are exposed;
- `npx tsc --noEmit`, `npm run build`, and `npm test` pass;
- `plan.md` Phase 14 updated with delivered behavior and what remains.

## Development Commands

```bash
npm run dev      # Turbopack dev server
npx tsc --noEmit
npm run build
npm start
```
