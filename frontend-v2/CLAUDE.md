# TIANYAN Frontend v2 - Engineering Guide

@AGENTS.md

## Purpose

This is the Tailwind CSS 4 + daisyUI rebuild of the platform frontend, tracked as **Phase 14** in
the workspace `plan.md`. It is **not yet the production frontend** — `frontend/` (MUI/Emotion)
keeps serving production until this app reaches route parity and a cutover is executed. See
`plan.md` Phase 14 for scope, decision rationale, and what remains before cutover.

Stack: Next.js 16 (App Router, Turbopack), React 19, TypeScript, Tailwind CSS 4, daisyUI 5.

## Required Project Files

Before starting implementation:

1. Read the workspace `../rule.md`.
2. Read `../plan.md`, specifically Phase 14 and its current "Left" list.
3. Follow the active scope and update `plan.md` Phase 14 after completing verified work.

## System Boundaries

Identical to `frontend/CLAUDE.md` until this app has its own equivalent modules — do not diverge
from these without updating both guides:

- Frontend and backend are separate applications.
- The AI backend is reached through the configured gateway; do not hardcode or replace that
  endpoint unless explicitly requested (see workspace `CLAUDE.md` § System Boundaries).
- Do not add Next.js internal API routes for AI-service operations.
- Browser requests to the AI backend must go through one shared authenticated client, equivalent to
  `frontend/lib/aiAuth.ts` — **port that file's logic** (session storage, refresh-token rotation,
  the concurrent-refresh dedupe) rather than reinventing it; it was built to fix real races.
  Until that client exists, no page here may call the AI backend directly from a component.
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
must not depend on page components. Same 300-line-file / 150-line-component review signal as
`frontend/CLAUDE.md`.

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
  `camera binding` — same vocabulary as the backend and `frontend/`.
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
3. Exercise the changed user flow when a runnable environment is available.
4. Verify error, loading, empty, and unauthorized states.
5. Preserve unrelated user changes in a dirty worktree.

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
- `npx tsc --noEmit` and `npm run build` pass;
- `plan.md` Phase 14 updated with delivered behavior and what remains.

## Development Commands

```bash
npm run dev      # Turbopack dev server
npx tsc --noEmit
npm run build
npm start
```
