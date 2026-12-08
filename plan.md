# TIANYAN Industrial Vision & Edge AI Platform — Plan & Status

**Last updated:** 2026-11-30 · **Owner:** AI Platform team · **Source of truth:** `AI_PLATFORM/plan.md`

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
| 0 | Workspace & Architecture | 🟡 | Runbooks, ADRs, topology, compatibility/release policy, manifest, and all CI gates are implemented and locally verified. **2026-07-30: fixed the frontend Docker build hanging indefinitely in `npm ci` (mixed npmjs.org/npmmirror.com lockfile, build network can only reach the latter) — `deploy/deploy.ps1 -Component all` includes frontend again.** Left: merge the workflow, then enable required checks on `master`. |
| 1 | Identity & Authorization | 🟡 | JWT + refresh, admin guards, project membership. **2026-11-18: SSO via Keycloak realm `srt` (§6 Phase 1.1): slices 1–3 of 5 built (ADR, migration 038, config, repository, OIDC client, `/v1/auth/sso/*` endpoints behind `OIDC_ENABLED`, SSO button on the login page, `AUTH_PASSWORD_LOGIN=all|admins`); not deployed, never run against the real Keycloak.** Left: owner/editor/viewer roles, authz tests, audit events, SSO. |
| 2 | Dataset & Labeling | 🟡 | Labeling loop, AI-assist, job-linked annotations. Left: dataset snapshots, review states, quality reports. |
| 3 | Model Training & Testing | 🟡 | Train/test/metrics/versions live. Left: reproducibility metadata, version compare, promotion/rollback. |
| 4 | Workflow Builder | 🟡 | Editor, blocks, publish, optimistic lock. **2026-09-24: logic generation now reads the real Node Setup (model classes, tracking, zones, tools) and every result passes a contract check + sandboxed dry-run — deployed; live generation on the real Workflow not yet checked.** **2026-10-07: undo/redo (buttons + Ctrl+Z/Ctrl+Shift+Z) and opt-in autosave in the editor — build/unit-verified, not yet browser-checked.** Left: hook extraction, migrations. |
| 5 | Workflow Tool Nodes | 🟡 | Registry + typed editors + Python adapters authored. **2026-07-30: fixed a critical bug where no tool node authored through the real UI could ever publish or bind at runtime (`tool_key`/`toolType` shape mismatch) — live-verified for Event; shipped per-node Model version selection (published-with-workflow, no separate deploy-time step); fixed camera bindings crashing every deployment (`config_overrides` shape mismatch); Model tool: dropped the broken "Execution Device" control, added IoU/max-detections tunables, YOLO object tracking with persistent `track_id`, and track-based stability filtering/confidence smoothing; removed the standalone "Zone / ROI" tool node (duplicated Camera's own zone/ROI system, which is the real one).** Left: live-verify remaining tool types, custom-tool admin. |
| 6 | Python Runtime & Packages | 🟡 | Admin registry, locks, isolated venvs. **2026-07-30: fixed `ResolveRuntime` never resolving any tool's packages for a real UI-authored workflow, and a malformed pip requirement line for range-constraint packages — both live-verified; shipped an internal PEP 503 package index (admin-uploaded wheels) so local-network-only Edges can install without public PyPI; admin can now fetch a package's wheel(s) directly from PyPI by name instead of downloading/uploading by hand.** Left: full air-gapped wheel bundles (distinct from the local-network case just delivered), install task contract, arch artifacts, scanning. |
| 7 | Edge Deploy & Execution | ✅ | **Completed on the Jetson 16 GB target.** Edge-owned Single-ingest/DeepStream, persisted desired topology, multi-camera/multi-Workflow isolation, multi-model cascades, TensorRT cache, Python metadata logic, evidence, shared WebRTC preview, recovery, rollback, and outbound control plane are live-verified. `pland.md` + `multimodel.md` contain the detailed proof. |
| 8 | Interactive Sessions | 🟡 | Slice 8.0 contract/auth foundation started. Must reuse the selected Edge's installed runtime, Tool bindings, model cache, and Single-ingest camera pipeline; no second server-side vision runtime. Left: Edge session control, bounded Python runner, output stream/history, cancellation/expiry, frontend Run/Stop. |
| 9 | Deploy Ops & Observability | 🟡 | Deployment WebSocket transcript, install progress, structured Edge journal relay, heartbeat resources, ingest/camera/branch/per-model metrics, Event/evidence history, and local Edge health are delivered. Left: durable searchable log retention, alerts, fleet capacity/SLO UI, audit timeline. |
| 10 | Admin, Governance & Security | 🟡 | Admin nav, member mgmt, package registry, guards, and central admin-owned Edge Registry with project assignment and device-access control. **2026-09-30: per-deployment `${KEY}` secret bindings (sealed at rest, served to the owning Edge only; ADR 008) + HTTP tool OAuth2 client credentials — source verified, not deployed or device-verified.** Left: secret vault, broader policies, durable Edge audit browser. |
| 11 | Production Hardening | 🟡 | AI Worker `yolo26n.pt` is bundled and deployed as `1.10.17-yolo26n-bundled`; offline load and production heartbeat discovery pass. A real GPU train smoke remains. Left: platform-wide rollback/DR, signing/SBOM, load/soak tests, SLOs and alerts. |
| 12 | Advanced Capabilities | ⬜ | Backlog; gated behind production baseline. |
| 13 | Events, Analytics & Dashboards | 🟡 | Contract + ingestion + Edge delivery (live-proven) + schema catalog/field-discovery + Event History screen + retention cleanup done. Left: analytics, dashboards. |
| 14 | Frontend UI Migration (`frontend-v2`) | 🟡 | **2026-09-30: `frontend-v2` is the only frontend — the MUI `frontend/` was deleted (production cut over 2026-09-17); CI/deploy/guides retargeted. The v1 container on :3001 is still running pending a decision.** Replace MUI/Emotion with Tailwind CSS 4 + daisyUI in a fresh `frontend-v2/` Next.js 16 app; `frontend/` keeps serving production untouched until parity. Scaffold, theme tokens, `lib/aiAuth.ts` port, Login page (+ 3D vision-scan hero), authenticated shell (Navbar + collapsible/responsive Sidebar) done and build-verified. **2026-10-07: every nav item is built (`lib/navigation.ts` all `built: true`); `DataTable`/`Dialog` shared primitives exist; Model Versions training runs now expand into a per-epoch learning curve.** Left: decide on the v1 :3001 container, CI/CD path for `frontend-v2` (registry 503), live browser click-through of recent features. |
| 15 | AI Platform MCP Server (`mcp-server/`) | 🟡 | Python/FastMCP server exposing all of `ai-service` (projects, datasets, labels, images/annotations, models, jobs, Workflows, deployments, Edges, Events, dashboards, members, users, package registry, workers) to MCP clients — logs in as a real user account, no new authorization surface. 65 tools across 13 domains shipped, package installs and tool registry verified. Left: provision a real service account, verify a live tool call through an actual MCP client, decide stdio-vs-hosted. |

---

## 2. Now (current focus)

**2026-09-15 priority: Edge stability and smooth preview (Phase 11, In Progress).**
Native CUDA failure recovery was observed at 10:32:38: child exit 1, relaunch one second later,
MVS and inference back at 10:32:40; the browser session remained failed. Next: eliminate the
CUDA trigger, measure camera-to-browser frame cadence, and recover preview sessions automatically.
A diagnostic build with a 30-update/s overlay ceiling, SDK output-length validation, and opt-in
five-second MVS grab/conversion and input/NVMM/H.264/inference rates is built and staged on `.245`.
Native fatal classifier and pose parser self-tests pass. Installer
`deploy/install-edge-media-diagnostics.sh` checks the binary checksum/dependencies and retains a
rollback backup. Operator sudo installation and live rate measurements are outstanding; no new
platform release or smooth-video qualification is claimed.

**2026-09-09 priority override — Critical QC remediation (Phase 11, In Progress).**
The user requested SEC-01 (required startup secrets), SEC-02 (private object storage with
compatible authorized downloads), then SEC-03 (Worker TLS verification). Address each ticket
separately with regression validation; HARD-06 credential mapping is a dependency of private
storage provisioning. Preserve API payload shapes, curated offline wheels, and existing camera
ownership. Deployment, live credential rotation, and the pending GigE soak are not performed by
this source-remediation task. Previous focus below is retained as historical context.

**Phase 7 is complete and is now the architectural base for Phase 8.** The Edge owns one persistent
Single-ingest/DeepStream process per device, decodes each camera once, and attaches isolated
Workflow branches. It restores desired topology after restart, reuses content-addressed TensorRT
engines, replaces only changed branches, isolates camera/Workflow/secondary-model failures, runs
multi-model detect→pose cascades, executes Python over correlated metadata, spools Events/evidence,
and serves shared WebRTC preview without opening extra RTSP sessions. Production validation is on
Jetson 16 GB; 8 GB certification is explicitly deferred until hardware exists.

**Current focus is Phase 8 Interactive Sessions, redesigned around that Edge runtime.** A dev
session targeting an Edge must attach temporary session logic to the existing camera/model branch
or reuse its cached artifacts; it must never create a competing RTSP ingest, duplicate TensorRT
pipeline, or a separate server-side vision executor. The Backend remains the authorization,
session-state, history, and WebSocket relay control plane; the Edge remains the device/runtime
execution plane.

Previously-tracked items here are all delivered — see §10 Change Log for each:

1. ~~Event History screen (frontend)~~ — 2026-07-29.
2. ~~Retention cleanup~~ — 2026-07-29.
3. ~~Verify `none` persistence mode against a real deployed Workflow~~ — 2026-07-29 (found/fixed a
   real ingestion-read bug). `aggregate_only` remains rejected at authoring time
   (`validateEventToolConfig`) — reserved for Phase 13.3/13.4, not yet buildable.
4. ~~Rollback + resource limits for the process supervisor~~ — 2026-07-30 (found/fixed three real
   concurrency bugs live).
5. ~~Per-node Model tool version selection~~ — 2026-07-30 (published-with-workflow, replacing the
   Deploy-dialog model step; live-verified latest/pinned/cross-project-rejection).
6. ~~Camera-binding deployment crash (`invalid_config_overrides`)~~ — 2026-07-30 (flat-vs-nested
   `config_overrides` shape mismatch between the Workflow editor and edge-agent; live-verified).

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
Workflow component refactor started; root and per-system runbooks with reproducible commands and safe
`.env.example` files; local/staging/production topology and deploy/rollback order; five accepted
ADRs; explicit cross-service/capability compatibility policy; `platform-version.yaml` release
manifest; Dependabot; and GitHub CI jobs for frontend lint/typecheck/build, AI Service test-race/
vet/build/container, empty-PostgreSQL migration replay, Edge test-race/vet/build plus ARM64 artifact,
worker syntax/container build, release-manifest validation, and Gitleaks.
Added a dry-run-first PowerShell deployment toolkit for immutable AI Service and AI Worker images,
remote Compose rollout, and a checksumed Linux ARM64 Edge Agent artifact for manual Jetson
installation. Frontend is intentionally excluded from the aggregate deployment until its container
dependency installation is configured for the organization's npmmirror.
**Next:** commit/merge the prepared workflow and configure GitHub branch protection/ruleset on
`master` so every named CI job is required. This cannot safely be done before the workflow is on the
remote branch, especially while the shared worktree contains unrelated user feature changes.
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

#### 1.1 SSO via Keycloak (realm `srt`) — 🟡 In Progress (slices 1–3 of 5 done 2026-11-18; slice 4 deployed and SSO LIVE in production; slice 5 and two findings open)

**SSO observed live, checked 2026-11-24 (read-only; the operator created the Keycloak client and set `OIDC_*` in the host `.env` themselves, not the assistant):**
the Keycloak client `ai-platform` exists (authorize probe: HTTP 200 for the registered redirect URI, HTTP 400 "Invalid parameter: redirect_uri" for another);
the host `.env` has `OIDC_ENABLED=true`, issuer, client id, redirect URL, origins `https://ai.dxfa.srt,https://tianyan.ai`, role `tianyan`, CA file, a client secret
(present, not read) and `AUTH_PASSWORD_LOGIN=all`; `GET /v1/auth/config` through the gateway returns `sso_enabled: true`. Two platform users are bound to a Keycloak
identity (`users.sso_subject`): `016252` (2026-11-19) and `015298` (2026-11-18), both system admins, so the employee-number claim matched `employee_id`; 10 of 12 users
have not used SSO. The container log shows a complete login at 07:46:51 (`start` 302, `callback` 302, `sso: login outcome=ok`, `exchange` 200).
**Findings:** (1) The assistant's own container recreate at 07:46:40 (for the live-preview limit change) discarded the in-memory login state, so two callbacks that were
in flight returned 400 a few seconds before the successful retry; I had not noticed SSO was already enabled when I restarted. Restarting ai-service interrupts any login
in progress (known limit of in-memory state). (2) The access log line for `GET /v1/auth/sso/callback` contains the one-time authorization `code` query parameter (3 lines
found, values not printed): the Go `chi` logger writes the whole request URI. The code is single-use, short-lived and bound to a server-side PKCE verifier and was already
redeemed, so the risk is low, but it breaks the "never log tokens" baseline; the gateway's own access log very likely records it too.
**Update, same day:** (1) fixed in ai-service 0.1.30: `RedactSensitiveQuery` (before the chi logger) replaces the values of `code`, `state`, `session_state`, `ticket`,
`access_token`, `refresh_token`, `id_token` and `token` in the logged request line (keys matched case-insensitively and after percent-decoding); handlers still see the real
values. Tested with chi's real logger and broken five ways on purpose. Deployed 08:58 local with no SSO activity in the preceding 3 min; live check: a fake callback through
the gateway returned 400 and the ai-service log showed `state=REDACTED&session_state=REDACTED&code=REDACTED` with 0 lines containing the test values. (2) **Still open:**
the gateway `gateway-nginx-1` on 192.168.100.9 logs the full request line (`log_format main … "$request"`), so the fake callback's `code=` value appeared in its access log.
Fix needs an nginx config change on the shared gateway (for example a `map` that redacts these parameters in a dedicated log format, or `access_log off` for the callback
location) and a reload; not done, awaiting a decision. Real authorization codes from past SSO logins sit in that log (single-use and expired, low risk).
**Update, gateway fixed (2026-11-24, after the operator's go-ahead):** on 192.168.100.9 the mounted `~/gateway/nginx/nginx.conf` now defines a `map $request_uri $log_request_uri`
(a request whose query contains `code`, `state`, `session_state`, `ticket`, `access_token`, `refresh_token`, `id_token` or `token` is logged as `<path>?REDACTED`, case-insensitive)
and a `log_format main_redacted`, used by `access_log` lines added to the two server blocks that serve the AI API (`ai.dxfa.srt dx.ai-vision.srt srt-platform.ai 192.168.100.9`, and
`tianyan.ai`). The regex was first proven in an isolated nginx of the same image; the live file was backed up as `nginx.conf.bak-pre-logredact-20261124` and rewritten in place (the
container bind-mounts the single file by inode, so `sed -i` would not have been seen), `nginx -t` passed, then a graceful `nginx -s reload`. Live check: fake callbacks through both
hostnames returned 400 and nginx logged `GET /api/ai/v1/auth/sso/callback?REDACTED`, 0 lines with the new test values, a normal request logged once as before, health 200.
Rollback: `cat ~/gateway/nginx/nginx.conf.bak-pre-logredact-20261124 > ~/gateway/nginx/nginx.conf && docker exec gateway-nginx-1 nginx -s reload` (write in place, not `cp`/`mv`).
**Limits:** only those two server blocks are covered (the other ~18 keep the old format, none serve the SSO callback); a percent-encoded key such as `%63ode=` is not recognised by
nginx's regex (the legitimate Keycloak redirect uses plain `code=`); log lines written earlier, including the first test value and real past codes, were not deleted.

**Slice 4 deployed 2026-11-18, SSO switched OFF (`OIDC_ENABLED` unset):** migration `038` applied to the production `ai_db`
(ledger shows 038; `users.sso_subject` TEXT NULL, unique partial index `idx_users_sso_subject`, 0 users bound); ai-service
`0.1.29` running on 192.168.100.5 (health 200; `GET https://tianyan.ai/api/ai/v1/auth/config` →
`{"password_login":"all","sso_enabled":false}`; `GET /v1/auth/sso/start` → 404 while SSO is off; worker/Edge traffic kept flowing;
the container resolves `sso.digitalx.srt` to 192.168.100.3 and sees `/etc/ai-service/srt-platform-root-ca.crt`); frontend-v2
`0.1.35` running on 192.168.100.6 (healthy; the served chunk contains the SSO code; baked API base `https://tianyan.ai/api/ai`).
Images were built locally and shipped with `docker save | gzip | ssh … docker load` (registry push is 503); image IDs matched
before and after the transfer. Host changes: `~/certs/srt-platform-root-ca.crt` (public CA), updated `~/docker-compose.prod.yml`
(`extra_hosts` + CA mount), backups `~/.env.bak-0.1.26-pre-sso` and `~/docker-compose.prod.yml.bak-0.1.26-pre-sso`; `~/.env` itself was
not edited. `deploy.ps1` was not used for the remote steps (PowerShell 5.1 turns docker's stderr progress into errors), the same
steps were run by hand. **Correction:** the redirect URI to register in Keycloak is `https://tianyan.ai/api/ai/v1/auth/sso/callback`
(the frontend is built with `https://tianyan.ai/api/ai`); `deploy/keycloak/ai-platform-client.json` and the runbook now say so.
Rollback: `AI_SERVICE_IMAGE=…/ai-service:0.1.26` / `FRONTEND_IMAGE=…/ai-frontend-v2:0.1.34` with `docker compose up -d --no-deps`;
the migration is additive and stays. **Not verified:** a login page rendered from `https://tianyan.ai` in a browser (the built-in
browser blocked the site with `ERR_BLOCKED_BY_CLIENT`, so only curl and the served bundle were checked), and everything that needs the
Keycloak client: enabling `OIDC_ENABLED`, the real token claims, the live SSO login and its refusals.

**Slice 4 prepared 2026-11-18 (nothing changed on Keycloak or any server):** `deploy/KEYCLOAK_SSO.md` (runbook: client import,
`.env` values, release order, live checks, tightening, rollback), `deploy/keycloak/ai-platform-client.json` (confidential
client `ai-platform`, Standard flow only, PKCE S256, redirect `https://ai.dxfa.srt/api/ai/v1/auth/sso/callback`, no secret),
and `ai-service/docker-compose.prod.yml` (`extra_hosts` for `sso.digitalx.srt` and a read-only mount of the company root CA;
`OIDC_*` reach the container through the existing `env_file: .env`). Read-only look at the backend host (192.168.100.5)
found: running image `ai-service:0.1.26`; no `OIDC_*` or `AUTH_PASSWORD_LOGIN` in `~/.env`; no `~/certs/` directory yet (the compose
mount needs the file to exist); `BROWSER_ALLOWED_ORIGINS` already lists `https://ai.dxfa.srt` and `https://tianyan.ai`; the container
cannot resolve `sso.digitalx.srt` today (the new `extra_hosts` fixes that). Still to do: someone with realm access creates the client and
puts its secret in the host `.env`; confirm the employee-number claim from a real token; deploy migration 038 + ai-service + frontend;
switch `OIDC_ENABLED=true`; run the live checklist; only then consider `AUTH_PASSWORD_LOGIN=admins`.

**Slice 3 delivered (source only, not deployed, never run against the real Keycloak or the real ai-service):**
Backend: public `GET /v1/auth/config` → `{sso_enabled, password_login}` (no secrets, JWT-exempt);
`AUTH_PASSWORD_LOGIN=all|admins` (default `all`; `admins` is refused at startup unless `OIDC_ENABLED=true`).
In `admins` mode a correct password for a non-admin returns 403 "password sign-in is limited to administrators;
use SSO" only after the password verified (a wrong password is still the ordinary 401, so nothing leaks to
someone without the password); admins keep a break-glass path; SSO-issued sessions refresh normally.
**Supersedes** the earlier plan item `AUTH_PASSWORD_LOGIN_ENABLED` (a global on/off would have locked out the
break-glass path and `mcp-server`). Frontend (`frontend-v2`): `lib/ssoFragment.ts` (pure, tested parser of the
`#sso_ticket=`/`#sso_error=` fragment: ticket must look like 32–128 base64url characters, unknown codes collapse
to a generic failure, prototype keys refused), `lib/ssoApi.ts` (typed client; falls back to password-only when the
config endpoint is missing or broken), `hooks/useAuthConfig.ts`, `hooks/useSsoLogin.ts` (removes the fragment from
the address bar first, exchanges the ticket exactly once even under StrictMode, then `/v1/auth/me` + `saveSession`),
`components/auth/PasswordLoginForm.tsx` (the former form, moved) and `LoginForm.tsx` ("Sign in with SSO" as the
primary action; password form below a divider, or inside an "Administrator sign-in" collapse in `admins` mode).
**Slice 3 verification:** Go build/vet clean, all packages pass except the same 2 `quicksetup` Python-sandbox tests
(environment). Backend tests for the mode matrix, the 403-vs-401 mapping through the real login operation, the
config endpoint and the middleware exemption — each guard broken on purpose and a test failed (mode check removed,
403 mapping removed, config route not public, restriction applied before the password check). Frontend:
`npx tsc --noEmit`, `npm test` (73 pass), eslint on the new files, `npm run build` clean; the parser tests were
broken on purpose three ways and failed. Exercised in the built-in browser against a throwaway mock of the auth
endpoints (not ai-service): SSO happy path (one exchange call, URL fragment removed, session stored, redirect to
`/projects`), coded error shown with no session, replayed ticket, malformed ticket (no backend call), `admins` mode
(collapse + the 403 message), SSO disabled and config endpoint 404 (both fall back to the original password-only
page), dark theme and 375 px width without horizontal overflow. Not verified: the real Keycloak, real ai-service
over the gateway (cookie/redirect with the real host and `/api/ai` prefix), light theme on the SSO states beyond the
default screenshot, and `OIDC_FRONTEND_ORIGINS` must contain the frontend origin that serves the login page
(`return_to` is built from `window.location.origin`).

**Slice 2 delivered (source only, not deployed, never run against the real Keycloak):**
`pkg/oidcclient` (go-oidc v3.14.1 + x/oauth2 v0.30.0, pinned because newer oauth2 forces Go 1.26 and the
service builds on Go 1.24; `go` stays 1.24.1) — discovery on first use, Authorization Code + PKCE S256, ID token
checked for signature/issuer/audience/expiry/nonce, access token for signature/issuer/expiry/`azp`-or-`aud`,
same subject in both, realm roles read from the verified access token only, private CA added to the system pool
and TLS never disabled. `usecase/auth/sso.go`: random state/nonce/verifier (5-minute, single-use, bounded),
`return_to` limited to the allow-listed frontend origins, role gate before any user lookup, user resolution by bound
`sub` then by the first string claim in `OIDC_USER_CLAIMS`, bind-once, no auto-provisioning, platform tokens via the
existing `issueTokens`, one-time 60 s ticket. `handler/http/sso_handler.go`: `GET /v1/auth/sso/start`,
`GET /v1/auth/sso/callback`, `POST /v1/auth/sso/exchange` (same body as login), registered only when
`OIDC_ENABLED=true`; JWT-exempt through `/v1/auth/sso/` in `pkg/middleware/auth.go`; covered by the existing
`/v1/auth/` rate limiter. Added beyond the plan: the state is also bound to the browser with an HttpOnly,
SameSite=Lax cookie (`tianyan_sso_state`), so a callback link handed to another person's browser is refused
(login CSRF). The ticket is returned in the URL fragment (`#sso_ticket=` / `#sso_error=<code>`), never the query.
**Slice 2 verification:** `go build`/`go vet` clean, `go build -mod=readonly` clean; all packages pass except the
same 2 `quicksetup` Python-sandbox tests (environment). Tests: fake TLS IdP (13 rejection cases, PKCE enforced at
the token endpoint, untrusted CA refused), usecase table tests, handler tests, middleware test, and an end-to-end
test driving a cookie-keeping client through start → IdP authorize → callback → exchange → a route behind the real
JWT middleware, plus refusals (replayed callback, callback given to another browser, foreign `return_to`, no role,
forged ID token, unknown employee). Each invariant was broken on purpose and a test failed: nonce, `azp`/`aud`,
role source, TLS verification, role gate, browser cookie, return_to allow-list, rebind guard (both layers), ticket
single use, subject-over-claim precedence, numeric ids, JWT exemption. Two mutations first survived (rebind guard has
two layers; cookie compared with the wrong value) — the second exposed a real test gap, now closed.
Not verified: any real Keycloak (claim names, role in the token, redirect URI, CORS/gateway prefix), multi-instance
use (state is in memory; ai-service runs as one instance), the compose files do not yet pass `OIDC_*` to the container.

**Slice 1 delivered (source only, not deployed; no SSO endpoint exists yet):** ADR 011
(`docs/decisions/011-oidc-sso-keycloak.md`); migration `038_user_sso_subject.sql` (nullable, unique,
length-checked `users.sso_subject`); `domain.User.SSOSubject` (`json:"-"`); repository
`GetUserBySSOSubject` and `BindSSOSubject` (sets only while NULL, never overwrites); `SSOConfig` +
`loadSSOConfig` for the `OIDC_*` settings, validated at startup and fail-closed when `OIDC_ENABLED=true`
(https only except loopback, secret from env only and redacted when printed, role gate cannot be emptied, CA file
must hold a PEM certificate). Nothing consumes the config yet; with `OIDC_ENABLED` unset the service behaves as before.
**Slice 1 verification:** `go build ./...`, `go vet ./...` clean; `go test ./...` passes except
`internal/usecase/quicksetup` (2 tests, the Python dry-run sandbox on this Windows machine fails to start
Python; that package imports neither auth nor repository — not caused by this change, not fixed). The DB test
`TestPostgresSSOSubjectBinding` ran against a disposable PostgreSQL 16 (migration applied twice; bind once,
refuse rebind, refuse a subject already used by another user, empty value rejected, inactive user still
visible). Both new invariants were broken on purpose and the tests failed (rebind guard removed; role-gate
check disabled), then restored. Not yet done: migration applied to the real database, `AUTH_PASSWORD_LOGIN_ENABLED`
(lands with the login UI in slice 3).

**Goal:** users sign in through the company Keycloak instead of typing a platform password, while
the platform keeps issuing its own JWT/refresh tokens so every authorization path stays unchanged.

**Inputs verified 2026-11-18 (read-only):** Keycloak 26.8.1 behind Caddy at `https://sso.digitalx.srt/auth`
(note the `/auth` prefix); realm `srt` OIDC discovery answers with issuer
`https://sso.digitalx.srt/auth/realms/srt`, grants `authorization_code` + `refresh_token`, PKCE `S256`.
Nothing inside realm `srt` (users, groups, claim names) has been inspected — no admin access used.

**Design (decisions taken):**
- **Protocol:** OIDC Authorization Code + PKCE, confidential client `ai-platform`, handled entirely by
  `ai-service` (backend-for-frontend). The browser never sees the client secret or Keycloak tokens.
- **Platform tokens unchanged:** after a verified login `ai-service` calls the existing `issueTokens`.
  Middleware, `ClaimsFrom`, project authorization, `IsAdmin`, and `frontend-v2/lib/aiAuth.ts`
  refresh handling are untouched. Edge per-device tokens and the Worker `SERVICE_TOKEN` are out of scope.
- **User binding:** match the Keycloak identity to `users.employee_id`. Claim order is configurable
  (`OIDC_USER_CLAIMS`, default `employee_id`, `employeeNumber`, `srt.adUsername`, `preferred_username`;
  the value is the 6-digit employee number such as `015298`, kept as a string so leading zeros survive). On first match store the Keycloak
  `sub` in a new nullable unique `users.sso_subject`; later logins match on `sub` first, so a changed
  `employee_id` cannot silently rebind an account to someone else.
- **No auto-provisioning:** an authenticated Keycloak user with no matching, active platform user gets
  403. An admin pre-creates users (existing Manage Member flow). Realm membership alone grants nothing.
- **Access gate = Keycloak role `tianyan` (added by the Keycloak admin 2026-11-18):** the ID/access token
  must carry the realm role (confirmed realm role; `OIDC_REQUIRED_ROLE`, default `tianyan`). Keycloak puts
  `realm_access.roles` in the **access token, not the ID token**, so the gate reads the access token after
  verifying its signature, `iss`, `exp`, and `azp`/`aud` against the `ai-platform` client (the same
  finding as the `ant-queen` client of this realm). Login is refused with 403 before any user lookup. The role is only
  a gate; it grants no platform permission and is checked on every SSO login, not just the first.
- **Admin stays local:** `is_system_admin` and project membership are never derived from IdP claims in this item.
- **Password login stays** (flag `AUTH_PASSWORD_LOGIN_ENABLED`, default true): required for the first
  admin `setup`, break-glass when the IdP is down, and `mcp-server/`, which logs in as a real user.
- **Token hand-off:** callback redirects the browser to the frontend with a one-time, ~60 s, single-use
  ticket (same pattern as `StreamTicketManager`); the frontend `POST`s it to `/v1/auth/sso/exchange`
  and receives the normal `AuthToken`. Tokens never travel in a URL.
- **Logout:** local logout (revoke refresh token) only in this item. Keycloak single-logout is a
  follow-up; until then the Keycloak session can sign the user straight back in.

**Slices (each verified before the next):**
1. ADR (next free number) + config (`OIDC_ENABLED`, `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`,
   `OIDC_CLIENT_SECRET` env-only, `OIDC_REDIRECT_URL`, `OIDC_USER_CLAIMS`, `OIDC_CA_FILE`, allowed
   post-login frontend origins) + migration `038` (`users.sso_subject`) + domain/repository methods.
2. OIDC verifier + usecase + handlers: `GET /v1/auth/sso/start`, `GET /v1/auth/sso/callback`,
   `POST /v1/auth/sso/exchange`. `state`, `nonce`, PKCE verifier held server-side with a 5-minute TTL.
   Added to the unauthenticated path list in `pkg/middleware/auth.go` and covered by the auth rate limiter.
   Use `go-oidc` + `x/oauth2` if `go.mod` allows; TLS verification is never disabled.
3. `frontend-v2`: "Sign in with SSO" on the login page, an SSO callback/exchange page reusing
   `useLogin`/`aiAuth.ts`, and hiding the password form when only SSO is enabled.
4. Operator + live: create the `ai-platform` client in realm `srt`, add the claim mapper if
   `employee_id`/`srt.adUsername` is not in the ID token, make `sso.digitalx.srt` resolvable and its CA
   trusted from the ai-service host, deploy, and run a real browser login.
5. Audit events for SSO login/failure (Phase 1 audit item), runbook, `platform-version.yaml` bump.

**Verification required (rule.md — each test must be shown to fail first):** ID token with a bad signature,
wrong `aud`/`iss`, expired, or wrong `nonce` is rejected; `state` mismatch and a replayed callback code are
rejected; an exchange ticket is single-use and expires; unknown user and inactive user get 403/no tokens;
a valid token without role `tianyan` is rejected with no user lookup and no tokens issued;
no IdP claim can set `IsAdmin`; one user's `sub` cannot be rebound to another `employee_id`. Then one real
login through `sso.digitalx.srt` from a browser, and a Keycloak outage proving password login still works.

**Open items before slice 4:**
- Confirm which attribute really arrives in the token (`employee_id` vs `srt.adUsername`) and that its
  value equals the `employee_id` already stored in the platform `users` table; decide how to reconcile mismatches.
- Exact public origin users reach the platform on (redirect URI is `<origin>/v1/auth/sso/callback`).
- ~~Restrict SSO to a Keycloak group~~ — resolved: role `tianyan` is the gate. Still to confirm: whether it
  is a realm role or a client role, and that the `ai-platform` client's token actually includes it
  (client scope / "full scope allowed"). **Update 2026-11-18:** confirmed a realm role. The new client must keep
  the default `roles` client scope and "Full scope allowed" so `realm_access` reaches the access token;
  proven only by decoding a real token in slice 4.
- Claim names are inferred, not observed: sibling projects (`ant`, `ant-queen`) read `preferred_username` /
  `employeeNumber` (example value `015298`) in realm `srt`, but their sample tokens are test fixtures. Slice 4
  decodes one real `ai-platform` token to fix the claim order; `srt.adUsername` was not seen anywhere.
- Environment reuse for slice 4: `sso.digitalx.srt` resolves to `192.168.100.3` (hosts entry managed by
  `E:\Projects\cert\set-tianyan-hosts.ps1`; use `extra_hosts` in the ai-service container) and the company
  CA is `srt-platform-root-ca.crt` in `E:\Projects\cert` (mount it and set `OIDC_CA_FILE`).
- Keycloak single-logout, and later admin-from-group mapping, are explicitly deferred.

**Exit:** a real user signs in through `srt` Keycloak and lands in the app with the same permissions as a
password login; all verification above is evidenced; no secret in source, logs, or plan.

### Phase 2 — Project, Dataset & Labeling Lifecycle — 🟡
**Goal:** reliable path from image ingestion to training-ready datasets.
**Done:** Project-first workspace; task-type CRUD; dataset list + image navigation; click-to-label;
ground-truth display; fast bbox drawing; inline searchable label select; in-canvas box delete;
annotation source/job association; batch AI-assist; job-specific annotation retrieval; auto-label
foundation; **RTSP camera capture into a dataset**, two backend paths sharing one poll contract —
edge-relayed (via a registered Edge camera_id) and backend-direct/no-Edge (caller supplies a raw
rtsp_url per request, no registration; disabled in prod until CIDR/port allowlist is reviewed) — see
the 2026-07-29 Change Log entries for the contract, its deviation from the originally-specified
synchronous API, and a superseded registration-based design that was replaced same day;
**Edge-camera Live Preview** (§7.1) implemented across all three systems, deployed, and confirmed
working end-to-end on real hardware (Jetson + real camera + browser) (2026-07-29) — see §7.1 Change
Log entries for the four real-environment bugs found and fixed along the way (huma output-status
panic, browser CORS header exposure, and ffmpeg PTS/frame-drop on this camera's RTSP stream).
**Next:** import validation + error reporting; bulk select/move/delete; review states
(draft/approved/rejected); dataset snapshots; label-schema migration policy; duplicate detection;
quality + class-distribution reports; labeling autosave/recovery; large-dataset perf tests; deploy
and hardware-verify Live Preview (Jetson + real camera + browser end-to-end).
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

**🔴 TICKET AL-01 — pre-label / auto-label stacks duplicate annotations on re-run (QC 2026-09-10).**
`POST /v1/projects/{key}/jobs` (`job_type: "predict"`, `save_annotations: true`) → `predict.py` →
`POST /internal/images/{id}/annotations/batch` → `mediaUC.AddAnnotations` → `CreateAnnotation`
(bare `INSERT`). `AddAnnotations` is **append-only with no de-duplication** — deliberately so it
never wipes `source: "manual"` work, but it also never clears its *own* prior output. Effects:
- Running auto-label twice on a dataset = every object boxed twice; N runs = N copies. No
  idempotency key, no clear-by-`source='ai_assist'`, no clear-by-`job_id`, no IoU/overlap merge.
- `job_id` is stored per row and `GET /v1/jobs/{job_id}/annotations` lists one run, but there is
  **no DELETE-by-job or DELETE-by-source** — `repository/interfaces.go` only has
  `DeleteAnnotationsByImage` and `DeleteAnnotation(id)`.
- Not caused by "Test model" sharing the route: the `save_annotations` flag cleanly gates the write
  on both sides — ai-service `createJob` defaults it false (`worker_handler.go` ~L323), `predict.py:42`
  defaults it false and only calls `_post_annotations` when true (`predict.py:158`), and all three
  old-frontend call sites set it correctly (`DatasetsTab.tsx:249` / `LabelingTab.tsx:816` true,
  `test_model.tsx:281` false). A test run that sends the flag correctly writes nothing. *If*
  duplicates appear after a "Test", the caller is wrongly sending `save_annotations: true`.
Fix (spans `ai-service` + `ai-worker`, not `frontend-v2`):
  1. Before a pre-label pass writes to an image, delete that image's existing `source = 'ai_assist'`
     rows (manual untouched) so a re-run *replaces* instead of *stacking* — new
     `DELETE /internal/images/{id}/annotations?source=ai_assist` the worker calls before the batch,
     or a `replacePriorAiAssist` flag on `addAnnotationsBatch` doing it in the same tx.
  2. Make `addAnnotationsBatch` idempotent per `(image_id, job_id)` (guards worker retries).
  3. `frontend-v2` `AutoLabelDialog`: detect existing `ai_assist` annotations and offer
     "Replace previous auto-labels" vs "Add on top" (needs a count/filter endpoint — none today).

### Phase 4 — Workflow Builder Foundation — 🟡
**Goal:** compose reusable Python Workflows from connected Tool capabilities.
**Done:** Workflow list/create/detail/save-draft/validate/publish; optimistic lock on `updated_at`;
immutable published versions; React Flow canvas (Python Main + Tool nodes); stable unique `nodeKey`
per instance; Colab-style ordered code blocks; connected-function snippet insertion; Tool property
modal; Packages modal + resolution; Deployment dialog; Camera node (Direct RTSP + Edge Camera);
heartbeat-backed Edge/Camera lists; initial split into types/definition/renderers/camera/deploy.
**2026-09-24: Generate logic is grounded in the saved Node Setup** (`ai-service`
`usecase/quicksetup`: `LogicContext` → prompt, contract check, sandboxed dry-run; `frontend-v2`
save-before-generate + "What the generator sees" panel). See §10 2026-09-24. Deployed 2026-09-24
(`ai-service:1.10.16-logic-grounding`, `ai-frontend-v2:1.0.3-logic-grounding`).
**Next:** generate once against the real `sizemark ocr tl5` Workflow on production; close the
contract-check gap for class names copied into local variables / substring tests; extract editor
orchestration into hooks; extract Notebook + Packages UI; Tool component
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
**2026-07-30: fixed the actual editor→runtime binding path** — every tool node authored through the
real UI previously failed to even *publish* (`node.type`/`node.data.toolType` and
`node.data.nodeKey`/`node.data.tool_key` shape mismatches between what the editor writes and what
`ai-service`/`edge-agent` read; see §10 Change Log). Live-verified for Event; Camera/Model/etc. share
the identical fix and binding code path but weren't individually live-deployed.
**2026-07-30: Model tool node — per-node version selection.** A Model node's own `model_key` config
(empty = latest project model version, resolved fresh per Edge download request; a pinned
`model_version_id` UUID = fixed) is published as part of the Workflow definition — the separate
Deploy-dialog model-selection step was removed entirely per user direction. Cross-project model
references are rejected with 404. Live-verified: latest resolution, same-project pinning (overrides
latest), and cross-project rejection all confirmed against a real edge-agent process.
**2026-07-30: fixed camera bindings (and any other node-scoped deploy parameter) always crashing a
deployment.** The Deploy dialog's camera bindings are sent as a flat `"nodeKey.field"` map but were
stored verbatim as `config_overrides`, while edge-agent's `mergeConfigOverrides` requires the nested
`{"nodeKey": {"field": ...}}` shape — every deployment with a camera binding failed with
`invalid_config_overrides` before a process ever launched. Fixed in ai-service
(`nestParameterValues`); live-verified end-to-end.
**2026-07-30: Model tool node — dropped "Execution Device", added real YOLO tunables.** The device
dropdown mapped "Auto" to a hardcoded `device=0` (broken on any GPU-less Edge) and ultralytics
already auto-selects CUDA/CPU on its own, so it was removed. Replaced with `iou`/`max_det` inference
tunables and a `track` toggle that switches inference to `model.track(..., persist=True)`
(ByteTrack), adding a persistent `track_id` per detection across frames on that node. Verified via
`go build`/`vet`/`test` + Python `pytest` (9 tests); not yet live-deployed against a real Edge with
ultralytics installed.
**Next (gap is real):** live-verify the remaining tool types end-to-end through the real UI (not just
regression tests) now that the binding path is real; Camera is still special-cased inline in the
editor (exit criterion "no tool-type branch in main editor" unmet); capability/permission
declarations, deployment-binding extraction, and a Tool adapter version contract are missing; Custom
Tool Extension (5.5) has no admin registration.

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
**2026-07-30: fixed package resolution for real UI-authored workflows** (`ResolveRuntime` required a
graph edge shape the editor never produces; separately, a malformed pip requirement line for any
range-constraint package) — both live-verified. **Shipped an internal PEP 503 package index**
(admin-uploaded wheels, served unauthenticated at `GET /v1/pip/simple/...`) so Edges with local
network access to `ai-service` but no public internet can `pip install` — live-verified end-to-end
(a package that exists nowhere else installed successfully into a real Edge's runtime venv via
`PACKAGE_INDEX_URL`).
**Next:** finalize runtime-install task contract; Edge polling + atomic claim; progress/complete/
failed/retry reporting; full air-gapped offline wheel bundles (distinct from the local-network case
just delivered — this Edge still has zero network reachability at all); amd64/arm64 artifacts;
vulnerability + license scanning; size/disk quota; runtime GC + reference tracking; admin
rebuild/revoke; signed URLs + checksums; dev-session runtime expiration.
**Exit:** published lock always resolves identically; production Workflows never install at exec
time; offline install supported; vulnerable/revoked packages blockable + traceable.

### Phase 7 — Edge Workflow Deployment & Execution — ✅
**Goal:** deploy and operate published Workflow versions reliably on Edges.
**Done:** Edge registration + token rotation; heartbeat + camera inventory; model-sync foundation;
deployment API client + create dialog; one deployment → one Edge; Camera nodes map to
heartbeat-reported keys; one Edge → many deployment records; a second, independent fast long-poll
channel (`GET /v1/edge/capture-requests`, ~18s server-side block) alongside the 30s heartbeat, used
for on-demand camera capture (see Phase 2 + 2026-07-28 Change Log); **Edge Workflow process
supervisor** — cursor-based `GET /v1/edge/deployments` long-poll (reconciliation is idempotent, no
per-caller cursor state needed server-side beyond the fingerprint), `GET /v1/edge/workflow-versions/{id}`
(authorized by active-deployment binding), `configure_workflow()` binding via a generated bootstrap
script, runtime prepare through the previously-unused `RuntimeManager.Prepare`, process
launch/stop/crash-detection, and status reporting — confirmed running a published Workflow
end-to-end locally (2026-07-29, see §10 Change Log for the six real bugs found and fixed along the
way, plus known limitations); **automatic rollback + a memory resource limit** — a deployment that
crash-loops past `maxDeploymentRestarts` after an Upgrade falls back to relaunching its last
stabilized script/revision instead of going dark, and a per-deployment RSS memory ceiling
(Linux-only, `DEPLOYMENT_MEMORY_LIMIT_MB`) kills and restarts a runaway process through the same
crash/backoff/rollback machinery — live-verified 2026-07-30, see §10 Change Log for three real
concurrency bugs found and fixed along the way.
**2026-07-30: model sync + config-override injection made per-node instead of per-deployment.**
`listModelNodeKeys` downloads each Model node's resolved artifact into its own directory
(`.../model/{nodeKey}/`) and `injectModelKeysIfUnset` always overwrites that node's `model_key` with
the local path — supports a deployment with multiple independently-versioned Model nodes. Also fixed
the flat-vs-nested `config_overrides` shape mismatch that crashed any deployment with a camera
binding (`nestParameterValues`, ai-service) — both live-verified against a real edge-agent process.
**2026-08-11 architecture closure:** `pland.md` delivered the Edge-owned Single-ingest v2 runtime:
one upstream RTSP session and one decode per camera; isolated Workflow branches; native tracking,
zones and exact-frame evidence; shared WebRTC preview; persisted desired topology and automatic
restart recovery; content-addressed TensorRT reuse; branch-only model/config replacement; Event and
evidence spooling across Backend outages; and failure isolation for camera, Workflow and evidence
legs. `multimodel.md` then delivered 1–4 models per dependent Workflow, one continuous primary
detect model, gated full-frame pose secondary models, correlated `event.models[tool_key]` Python
metadata, per-model heartbeat metrics, and verified secondary failure isolation. Independent models
remain independent Workflows while sharing the same ingest.
**Deferred/non-blocking:** Jetson 8 GB certification (no device available), CPU quota, and making
Single-ingest v2 the unconditional default before the existing 24-hour soak gate completes. The
current certified target is Jetson 16 GB and v1 rollback remains available for one release window.
**Exit:** Edge converges to backend desired state after restart/network recovery; multiple Workflows
**Exit result:** passed on the Jetson 16 GB canary. Detailed acceptance evidence remains in
`pland.md` and `multimodel.md`; those implementation plans are subordinate records, not competing
future roadmaps.

### Phase 8 — Interactive Workflow Sessions — 🟡
**Goal:** run Python blocks during development without a production deployment.
**Architecture decision:** Edge-first, not a second vision runtime. A session selects an Edge and
uses its prepared runtime, Tool bindings, cached model engines, and existing Single-ingest camera
pipeline. The Backend stores/authorizes immutable session definitions and execution history and
relays commands/output; the browser never connects directly to the Edge. A server-only executor may
later support pure Python Workflows with no Edge/device Tools, but must not become an alternate
camera/model execution path.
**Deliverables:** create/get/stop/expire session with selected Edge; attach/detach temporary session
logic without disturbing deployed branches; run one/all blocks; ordered stdout/stderr/result/
display/tool-events; cancel + timeout; per-session vars/outputs; runtime-lock reuse; WebSocket relay;
reconnect + durable history.
**Security:** sandboxed fs/process; network policy; no root; secrets only for bound Tools; output/log
size limits.
**Done:** slice 8.0 session contract foundation: a session now stores the validated immutable
Workflow definition supplied by the editor (or the current draft when omitted), rejects plaintext
credentials, and enforces the owning project's read/update authorization on every get/stop/execute
operation. Terminal sessions reject new executions and block executions require a block ID.
Migration 030 backfills legacy placeholder sessions with an empty non-executable definition.
**Next:** slice 8.1 Edge session command/poll contract and bounded Python metadata runner; slice 8.2
ordered durable output plus WebSocket replay/live relay; slice 8.3 frontend Edge selector and
Run/Stop/output wiring; slice 8.4 cancellation, expiry, reconnect and cleanup verification. Reuse
the deployment runtime/model preparation code—do not build another installer or inference engine.
**Exit:** a failed block never corrupts the published Workflow; sessions expire + release resources;
output stays tied to the correct block/execution.

### Phase 9 — Deployment Operations & Observability — 🟡
**Goal:** operate the platform without reading container logs by hand.
**Done:** deployment create/start/stop/upgrade/remove APIs; live WebSocket deployment transcript
with Edge journal/install progress; automatic rollback state; Edge local status UI; heartbeat CPU,
RAM, disk, temperature, cache and spool health; per-camera FPS/bitrate/reconnect/last-frame state;
per-Workflow branch state; per-model FPS/duty/engine/error metrics; Event/evidence history with Edge
and camera attribution. Secrets, camera URLs and payloads are redacted from operational logs.
**Next:** deployment list/detail/rollback UX; persist and search structured logs by project/Edge/
Workflow/deployment/node/block/level; metric retention and charts; stale-heartbeat/offline UX; alert
rules/notifications; operational audit log; fleet health/capacity and SLO dashboard.
**Exit:** operators diagnose common failures from the UI; logs/metrics have retention; alerts don't
leak secrets; stale vs offline distinguishable.

### 9.6 Edge Agent Self-Update — 🟡 In Progress (signed bundle implementation; Jetson acceptance pending)

**Current (2026-11-11, candidate 1.9.42):** ADR 010 supersedes the proposed
single-binary design below. System Admin release publication, manual per-Edge jobs,
opt-in `auto_idle`, migration 037, persistent history/audit, heartbeat capability/key/
fingerprint gating, signed Agent/native pair installation, safety gates and independent
pair rollback are implemented. Offline signing/build and one-time bootstrap helpers
are present. PostgreSQL concurrency/ownership, Linux recovery, Go race tests, frontend
build/typecheck/lint/unit tests validate the portable implementation; Jetson systemd/
native acceptance, production trust provisioning, deployment and authenticated browser
checks remain pending. See `docs/edge-agent-updates.md` for evidence and rollout.

**Historical 1.9.40 baseline (superseded by ADR 010):**

**Delivered in edge-agent 1.9.40 (2026-11-02):**
- `edge-agent/agent_update.go`: `applyAgentUpdate` downloads to a staged file, checks SHA-256 against the
  advertised digest and an Ed25519 signature over that digest, refuses downgrades unless flagged, requires
  `https`, caps size, backs up the current binary to `edge-agent.previous`, records `pending-update.env`, and
  only then renames the staged file into place. Nothing under the binary path changes before both checks pass.
- Fail closed: the public key is injected with `-ldflags "-X main.updatePublicKey=<base64>"`. The 1.9.40
  artifact is built **without** a key, so it refuses every update until a key is provisioned.
- `heartbeat.go` acts on an optional `agent_update` field in the heartbeat response. Old backends never send it.
  On success the agent exits with status 75; `RestartForceExitStatus=75` in the unit makes systemd start the new binary.
- `deploy/edge-agent-update-guard.sh` (installed to `/usr/local/bin/edge-agent-update-guard` by the installer)
  runs as `ExecStartPre=-`. It counts starts while an update is unverified and restores `edge-agent.previous`
  after 3 starts without verification. The agent clears the record after running for 2 minutes.
- **Deviation from the design above:** verification is "stayed up 2 minutes", not "heartbeat succeeded within
  10 minutes". A backend or network outage must never roll back a good release. Item 5 of the design is
  superseded by this rule.
- Verified: `go build`, `go vet` pass. Tests pass for signature/digest/downgrade/http/size/no-key rejection, the
  success install, version comparison, and the verification clear. Deliberate-failure check: the signature check
  was disabled once and `TestApplyRejectsSignatureFromAnotherKey` failed as it should; the check was restored.
  Guard script run under Git sh: no pending state (no-op); first start (count 1, binary kept); counts 2 and 3
  kept; fourth start restored the previous binary and removed the record.
- `go test ./...`: only `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk` fails, same as before this change.

**Historical gaps at 1.9.40 (implementation addressed above; device acceptance still pending):**
- Backend: no release table, no desired-version setting, and no `agent_update` in the heartbeat. Nothing sends an update yet.
- Signing key: none generated or provisioned. Decision on the scheme and where the private key lives is still open.
- Safety gate: the agent does not yet wait for an active interactive preview session or a deployment transition
  before restarting (the design requires it). Today an update applies as soon as it arrives.
- Devices: the unit file and guard change only reach a device through the installer or a manual copy. Devices
  installed before this change still have the old unit (no guard, no exit-75 restart) and cannot self-update.
- Not verified on a device: the guard, the exit-75 restart path, and rollback under systemd.

**Goal:** an admin chooses the agent version for an Edge (or a group of Edges); each device downloads,
verifies, installs, and proves the new binary itself, and rolls back automatically if it does not come
back healthy. No SSH per device.

**Historical deployed baseline:** there is no centrally deployed agent update path. Every upgrade is manual (`deploy/install-jetson-edge.ps1` or an
ad-hoc scp + `systemctl restart`, as done for 192.168.76.97 on 2026-11-02). The agent runs as root under
`edge-agent.service` (`Restart=on-failure`).

**Historical proposed design (superseded by accepted ADR 010):**
1. **Release record (backend).** New table `edge_agent_releases` (version, sha256, artifact storage key,
   signature, min `ai_service` version, created_at). Admins publish a release from the `artifacts/` build;
   the backend never accepts a URL or hash from a device or request body.
2. **Desired version (backend).** `edges.desired_agent_version` (nullable = keep current). Settable per Edge
   and per project by admins only; authorized through the existing project/admin usecases.
3. **Delivery over heartbeat.** When desired ≠ running, the heartbeat response carries an optional
   `agent_update` object (version, short-lived presigned URL, sha256, signature). Old agents ignore the
   field, so this is an additive contract change; `EventEnvelope v1` is untouched.
4. **Agent updater (`edge-agent/agent_update.go`).** Download to a temp file in a `0700` directory; verify
   sha256 **and** an Ed25519 signature over the hash with a public key compiled into the agent; refuse
   downgrades unless the release is flagged; write temp + fsync + `os.Rename`, keep the previous binary as
   `edge-agent.previous`, then restart.
5. **Post-update verification and rollback.** The new binary writes a "pending verification" marker. It is
   cleared only after a successful heartbeat and a successful local status check. If the marker survives
   past the deadline, or the process crash-loops after an update, a watchdog restores `edge-agent.previous`
   and reports `rolled_back`. This needs either a `systemd` `OnFailure=`/`ExecStartPre=` helper or a
   restart policy change in `edge-agent-production.service`; decide during design.
6. **Safety gates.** Do not start an update during an active interactive preview session, a deployment
   transition, or an Edge `stalled`/`reconnecting` state. The spool is already durable and is not drained
   before the restart. A per-Edge update window is optional (decide with the user).
7. **Status visibility.** The Edge detail page shows running version, desired version, and update state
   (`pending` / `downloading` / `verifying` / `installed_unverified` / `ok` / `failed` / `rolled_back`).
   The state is reported through the heartbeat, not a new endpoint.
8. **Bootstrap.** Devices on agent ≤ 1.9.38 do not understand `agent_update`, so the first version containing
   the updater (1.9.40) must be installed manually once per device. Plan for this in the rollout.

**Security rules (must hold):**
- Signing private key is kept offline; never in the repo, the backend, or a device. Only the public key ships.
- The artifact is served only from the release record; presigned URLs expire within minutes; storage stays
  private (SEC-02 direction in the Critical QC remediation).
- No install step writes to `/usr/local/bin` before both the sha256 and the signature check pass.
- Never log presigned URLs, tokens, or the registration secret.

**Historical open decisions (resolved in ADR 010; signing identity provisioning remains pending):**
- Signing: Ed25519 with an offline key (proposed) or another scheme already used in the organisation?
- Artifact storage: the existing MinIO bucket used for model artifacts, or a new bucket?
- Trigger: manual per Edge only, or also a project-wide default that applies on heartbeat?
- Update window and whether to wait for an idle spool.
- Rollback threshold: how long a pending update may stay unverified before rolling back (proposed: 10 min,
  or 3 crash-restarts, whichever is first).

**Historical plan of work (current implementation and rollout follow ADR 010):**
1. Decision record (ADR) for signing, storage, trigger, and rollback policy.
2. Backend: migration for `edge_agent_releases` and `edges.desired_agent_version`; release publish and
   desired-version endpoints (admin only); `agent_update` in the heartbeat response; table + usecase tests.
3. Agent: updater, verification marker, rollback helper, unit-file change if needed; unit tests for
   verify/install/rollback; `go build`, `go vet`, `go test ./...`.
4. Frontend (`frontend-v2`): version and update-state display; admin set-desired control; loading/empty/error
   states; typecheck and build.
5. Release 1.9.40 with the updater; manual bootstrap on the three devices in use.
6. Canary on one Edge, then the fleet.

**Acceptance criteria:**
- Canary update completes with the spool event count unchanged across the restart (measured before and after).
- A release whose sha256 does not match is rejected; the installed binary is byte-identical afterwards.
- A release signed with a different key is rejected.
- A deliberately broken build (fails health) rolls back automatically; verify this by shipping one on purpose
  and watching it fail (per the Verification rule: a green check must be able to turn red).
- A downgrade request is refused unless the release is flagged.
- Only admins can set a desired version; a member or an unauthorized caller gets 403/401 (tested).
- No presigned URL, token, or secret appears in the agent log or the backend response logs.

**Known limitations to record when built:** devices without internet still need the backend gateway
reachable (the same path heartbeat uses); the first update of each device is manual.

### Phase 10 — Administration, Governance & Security — 🟡
**Goal:** centralize policies affecting all projects/packages/Edges/Workflows.
**Done:** Administration nav section; Manage Member; Package Registry; package settings; SCADA/Factory
mapping restricted to System Admin; System-Admin route guards; admin Settings page for the Logic generator
(2026-11-26, built, not deployed; see Change Log).
**Next:** secret vault + binding management; Edge policy (approved versions, capabilities, quotas);
Tool policy (network/topics/drivers/destinations/permissions); package vuln + license policy;
artifact retention/deletion; audit-event browser; admin Edge inventory + remote diagnostics; worker
inventory + GPU capacity; backup/restore; key/token rotation; security headers, CSP, dependency
scanning, pentest.
**Exit:** every privileged change has actor/time/target/before-after audit data; secret values never
returned after creation; policies enforced in backend + runtime, not only frontend.

### Phase 11 — Production Hardening & Release — 🟡
**Latest gateway scope (2026-11-30):** Peeko/admin/FA hostnames also removed at operator request; 8 names/IP entries, 39 routes remain. Production checks 41/41; backend retained for live dependencies.

**2026-11-30 retirement cleanup:** deployed after migration; 11 names/IP entries and 43 routes remain, retaining the requested material/curing entries. Production verification 47/47 and real clients 5/5 pass. See `deploy/caddy/README.md`.

**2026-11-30 shared gateway:** Caddy 2.11.9 now serves 192.168.100.9:80/443 with existing certificates, IP allowlists and application routes. Retired IAM API-key exchange/cache and Bifrost response substitution were omitted by operator instruction. Production checks pass 80/80 plus 5/5 real allowlisted-client checks; nginx and the canary remain stopped for rollback. Existing IAM/test-FA/holiday upstream outages remain. See `deploy/caddy/README.md`.

**Goal:** predictable, recoverable, scalable releases.
**Deliverables:** env-specific config (dev/staging/prod); automated migration checks; backward-compat
rolling upgrades; service/worker/Edge compat matrix; image signing + provenance; SBOM; backup/DR
drills; DB perf + index review; load tests (API/WebSocket/annotations/jobs/heartbeat); large-dataset
+ multi-Edge soak; runbooks + incident procedures; release notes/changelog; SLOs + error budgets.
**Done:** AI Worker configuration validation; TLS verification/private-CA support; bounded
retry/backoff including 429 and `Retry-After`; registration retry; thread-isolated HTTP sessions;
correct multi-job pull capacity; fixed backend cancellation and fast-job inflight races; bounded
atomic dataset downloads; non-root immutable container build; hardened Compose without Docker-socket
auto-updater; CPU-safe regression suite and container runtime smoke test. Edge production baseline:
JetPack 6.2 + DeepStream 7.1 native runtime, atomic Agent/native installation with rollback copy,
outbound-only Backend control, persisted desired topology, TensorRT/model cache reuse, durable Event
and evidence spools, exact-frame evidence recovery, shared WebRTC preview, branch/camera/model
failure isolation, resource/health heartbeat, deterministic Single-ingest and multi-model tests, and
live canary validation on Jetson 16 GB.
**2026-11-24 preview candidate:** shared local WebSocket signalling and native closure-cycle fix
pass Go/JS tests and isolated Jetson eight-camera/six-round media tests; production installation,
real-camera browser acceptance and soak remain pending. See `docs/edge-preview-fix-2026-11-24.md`.
**Next:** pin and scan the complete transitive Python environment with SBOM/provenance; durable
terminal-report outbox; complete the running Edge 24-hour soak before enabling Single-ingest v2 by
default; sign/version the Edge Agent plus native runtime as one compatibility-tested release bundle;
GPU fixture/e2e, failure recovery and multi-worker soak tests; then remaining platform-wide
deliverables above. Jetson 8 GB is a future certification target, not the current release minimum.
**Exit:** rollback tested; migrations have recovery plans; platform survives expected worker/Edge
disconnects; critical paths have SLOs + alerting.

### Phase 12 — Advanced Platform Capabilities — ⬜
**Goal:** extend the platform after the production baseline is proven (do not start before dependent
gates are complete).
**Candidates:** Workflow templates + marketplace; reusable subflows; conditional/branching nodes;
distributed Workflows across Edges via messaging; federated dataset collection; active learning +
review queues; auto-retraining policies; A/B + canary model deployment; fleet-wide deployment waves;
centralized feature/event storage; multi-site + multi-tenant isolation; digital-twin integration.
Multi-model inference itself is no longer an advanced candidate: dependent detect→pose cascades are
part of the completed Phase 7 baseline. Future work here means arbitrary DAG scheduling or model
fusion beyond that bounded contract.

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
  history API; ✅ **schema catalog** + **field-discovery API** (2026-07-29, derived from actually-
  ingested Events, not declared-but-unused node config — see Change Log). ⬜ dead-letter;
  ⬜ `aggregate_only`.
- **13.2 Edge Delivery:** ✅ `tools.event.emit`; ✅ published-definition binding (workflow/deploy/Edge/
  camera/trace); ✅ bounded spool + retry/backoff + ack + reject-new overflow; ✅ payload-free logs +
  no payload dead letters; ✅ payload-free delivery-health status; ✅ auto-bind from the Workflow
  process supervisor — `deployment_supervisor.go`'s bootstrap script calls
  `configure_workflow(definition, context)` via `deploymentEventContext` with
  `{project_id, workflow_version_id, deployment_id, edge_id}` (the real database UUIDs — see the
  2026-07-29 Change Log entry for a real 403 bug found and fixed here) for every launched process,
  the exact fields `EventTool.emit` requires; ✅ **live-proven end-to-end** (2026-07-29) — a
  published Workflow with a real Event Output node, deployed through the process supervisor, had
  every `tools.event.emit()` call reach `GET /v1/projects/{key}/events` with correct identity and
  retained `full_payload`.
- **13.3 Analytics Query Layer:** ⬜ typed filter/group/aggregate/time-bucket from schema catalog;
  retention jobs + rollups + indexes; query limits + tenant isolation + field policy; saved queries.
- **13.4 Dashboard & Report Builder:** ⬜ pick Event type + fields; KPI/table/time-series/category/
  distribution widgets; persist layout/filters/queries/sharing/schema-version; schema-evolution
  handling; export + scheduled delivery (after queries stable).

**First vertical slice status:** ✅ node in palette · ✅ configure type/schema/persistence · ✅ consistent
frontend+backend rejection · ✅ published Workflow preserves contract · ✅ automatic Edge emission
(live-proven) · ✅ AI Service acks + stores per mode · ✅ Event History screen (2026-07-29).
**Exit:** same contract enforced at authoring/emission/ingestion/query; duplicates don't create
duplicate Events; `none` leaves no retained payload anywhere; a user can build a widget from
discoverable retained fields; retention + authz have automated tests.

---

### Phase 14 — Frontend UI Migration (`frontend-v2`) — 🟢 (cut over to production 2026-09-17)

- 2026-11-24: Zone/ROI still capture reads the first available decoded video frame. Frontend tests and build passed; production camera verification pending.
**Goal:** replace the MUI/Emotion-based `frontend` with a Tailwind CSS 4 + daisyUI UI, addressing
the 2026-08-26 UX/UI evaluation's findings (no centralized design tokens, MUI-default palette never
actually chosen, low-contrast Login, scattered hard-coded styling) with a real design system
instead of patching MUI in place.

**Core decision (2026-09-09):** build in a **separate** Next.js app, `frontend-v2/`, rather than
migrating `frontend/` in place. `frontend/` keeps serving production unchanged for the whole
migration; `frontend-v2` is cut over only once it reaches feature and route parity. This trades
temporary duplication (two frontends, two deploy targets) for zero regression risk to the
production UI while ~86 components (75 of them importing MUI) are rebuilt.

**Stack:** Next.js 16.3.4, React 19.2.8, TypeScript, Tailwind CSS 4, daisyUI 5.7.32, Inter + Noto
Sans Thai (UI) + JetBrains Mono (technical identifiers only) via `next/font/google`. Same
architecture rules as `frontend/CLAUDE.md` (pages → feature/hook → domain component → typed API
client → `aiFetch`-equivalent; no Next.js internal API routes for AI-service operations; gateway
boundary unchanged) — carried over verbatim until `frontend-v2/CLAUDE.md` is written.

**Design tokens (`app/globals.css`) — redesigned 2026-09-15 (explicit spec, light/purple
industrial-software direction, superseding the 2026-09-10 dark-navy-blue entry below):** a single
daisyUI theme, `tianyan` (`default: true`, `prefersdark: false`, `color-scheme: light`). The
toggle was removed the same day this shipped, then **re-added same day** ("ทำ dark theme ด้วย") —
`hooks/useTheme.ts` restored, `Navbar`'s Sun/Moon button back, `GenerateCodeTab`'s Monaco theme
switches `vs-dark`/`light` again. **`tianyan-dark`** (`prefersdark: true`): `base-100` `#1c1730` ·
`base-content` `#f2f0f7` · `primary` `#8b5cf6` (brighter purple than the light theme's `#6d28d9` —
needed for contrast against a dark ground; content stays white, ~4.1:1 against it, enough for the
bold 15–16px button text this app uses everywhere, though under the 4.5:1 AA floor for regular-size
body text if that combination were ever used for paragraph copy) · `secondary`/`accent` lighter
violet steps with dark content · functional colors flipped to their light/bright variants
(`success` `#4ade80`, `warning` `#fbbf24`, `error` `#f87171`, `info` `#60a5fa`, all with a matching
dark `-content`) so they read against a dark surface instead of disappearing into it. Same
radii/size/border/depth/noise as the light theme. `VisionScanScene`'s literal WebGL colors (can't
consume CSS vars) were re-picked to read against either theme — `SCAN_COLOR` moved to the brighter
`#8b5cf6` step so it isn't a low-contrast dark purple on a dark hero panel.
Palette: `primary` `#6d28d9` (purple) ·
`secondary` `#8b5cf6` · `accent` `#7c3aed` · `base-100` `#ffffff` · `base-200` `#f5f6fa` · `base-300`
`#e4e7ed` · functional colors (`info`/`success`/`warning`/`error`) at higher-contrast, more muted
hues than typical (`success` `#15803d`, `warning` `#b45309`, `error` `#b91c1c`, all with white
`-content`) for the accessibility-first/40–60+-user-age direction. Radii opened up from the old
tight operator-console values to `0.5rem` (selector/field) / `0.75rem` (box) — "modern industrial
software" reads rounder than the old dense-console look. Body font-weight is 500 by default (never
400) — the explicit brief was that thin/light weights are hard to read for the target age range;
`font-light`/`font-thin`/`font-extralight` audited for and confirmed absent app-wide already. Every
literal hex that mirrored the old blue `primary` (`#7692ff`, plus one stray cyan `#22d3ee`) was
swapped to the new purple `#6d28d9` — `AnnotationCanvas`/`AnnotationSidePanel`/`LabelPalette`
`DEFAULT_COLOR`, `FactoryMapScene` `MARKER_COLOR`, `AnalyticsWidget` chart `COLORS[0]`,
`LiveMonitorView`'s zone-polygon stroke, `ZoneEditor.ZONE_COLORS[0]`, and `VisionScanScene`'s
`SCAN_COLOR` (its `DIM_COLOR`/`EDGE_COLOR` were also re-picked lighter — they were dark tones tuned
to stay faint against a dark navy ground; against the new near-white `bg-primary/5` login panel
they'd have read as high-contrast dark shapes instead of "barely there until scanned"). Login page
(`app/page.tsx` + `LoginForm.tsx`) rebuilt per spec: light-purple branding panel + white form panel,
`text-3xl` heading, `h-12` inputs/button, visible `focus-visible:ring-primary/30` states. Sidebar
section labels and nav-item weights bumped for legibility (`font-bold`/`font-semibold`, no more
`font-mono` uppercase micro-text for section headers). Projects page/cards got the spec's card
border/hover states, a real (not fabricated) "Total Projects" stat tile, and a proper `badge` for
project type replacing a tiny mono uppercase label. Shared `components/ui/Dialog.tsx` (used by
every dialog built this session) got a visible `modal-box` border and bolder title — cascades to
every dialog that already builds on it without touching each one individually.
Superseded 2026-09-10 entry, kept for history: two named daisyUI themes, `tianyan-dark` (default)
and `tianyan-light`, toggled via `data-theme` on `<html>`, a blue brand ramp — `#091540` navy ·
`#1B2CC1` blue · `#7692FF` periwinkle · `#ABD2FA` light blue — tight 0.25–0.5rem radii.

**Done:**
- `frontend-v2/` scaffolded (`create-next-app`, App Router, TypeScript, ESLint, Turbopack).
- `daisyui`, `lucide-react`, `zustand` added.
- `tianyan-dark`/`tianyan-light` theme tokens and font wiring in `app/globals.css` + `app/layout.tsx`.
- Proof-of-concept home page using daisyUI components (`badge`, `btn`) on the new theme.
- `lib/aiAuth.ts` ported from `frontend/lib/aiAuth.ts` (session storage, refresh-token rotation,
  the dedupe-concurrent-refresh Web Locks logic, the consecutive-401 fatal-vs-blip heuristic in
  `aiFetch`) — kept verbatim except the `upstreamPath` regex that rewrote
  `/projects/:id/datasets/:id/images` to `/datasets/:id/images`, which was a compat shim for
  `frontend`'s retired Next.js proxy era; `frontend-v2` has no such history and calls the correct
  path directly. `.env.example` added with `NEXT_PUBLIC_AI_API_BASE_URL`.
- **Login page** (`app/page.tsx` + `components/auth/LoginForm.tsx` + `hooks/useLogin.ts`): show/hide
  password, proper `autoComplete`, error alert, and the dead `href="#"` Register link replaced with
  "contact your system administrator" (frontend's original always linked nowhere — see
  `UX_UI_EVALUATION.md`). Hero is `components/three/VisionScanScene.tsx`, a procedural Three.js
  point-cloud icosahedron swept by a scan plane (no external 3D asset/Blender needed). Two real bugs
  found and fixed while building it: `THREE.Clock` is deprecated in three@0.186 (→ `THREE.Timer`),
  and an initial `gl_PointSize`/blending mistake made points merge into a blurry mass instead of a
  legible field (fixed with a corrected size formula + additive blending + distance-based alpha).
- **Authenticated shell**: `app/(app)/layout.tsx` — a full-width `Navbar` (`h-16`, fixed height) on
  top, then a daisyUI drawer below it holding `Sidebar` + page content (permanent/sticky sidebar
  from `lg` up, slide-in overlay below it, pure-CSS via a checkbox — no JS needed for mobile
  open/close). The sidebar sits *below* the Navbar, not full-viewport-height beside it — daisyUI's
  mobile overlay defaults to `position: fixed; top: 0`, so it's explicitly offset
  (`top-16 h-[calc(100dvh-4rem)]`, reset to `lg:h-full` at `lg:` so the sidebar stretches to the
  drawer's full height there instead of shrinking to its content — that offset must stay in sync
  with Navbar's `h-16` if either changes. Getting this to actually reach full height also required
  fixing the root height chain: `app/layout.tsx`'s `<body>` uses `min-h-screen` (viewport-relative,
  definite) instead of `min-h-full`, and every layout down the chain carries `flex-1` — a chain of
  `min-height: 100%` alone does not give descendants a definite height to resolve their own
  `h-full` against, which is why the sidebar was silently stopping short of the page bottom before.
  `components/layout/Navbar.tsx` (logo, name, theme toggle, user, logout) +
  `components/layout/Sidebar.tsx` (3-section nav ported from `frontend`'s `router/index.tsx`
  `pageRouterSafety` registry — `lib/navigation.ts` — with admin-only gating and a collapsible
  icon-only desktop mode). `app/(app)/dashboard/page.tsx` is a placeholder proving the session
  round-trip (login → redirect → read session → logout), not a real dashboard.
  New hooks: `useTheme`, `useSidebarCollapsed`, `useStoredUser` — all `useSyncExternalStore`, not
  `useState`+`useEffect`, for hydration-safe localStorage reads (see bugs below).
- **Three real bugs found and fixed** while building the shell: (1) ESLint's
  `react-hooks/set-state-in-effect` correctly flagged calling `setState` synchronously inside an
  effect body to read `localStorage`/`matchMedia` — fixed by switching to `useSyncExternalStore`,
  the React-sanctioned API for this exact case. (2) `useSyncExternalStore` then infinite-looped
  because `getStoredUser()` (`lib/aiAuth.ts`) returns a new object from `JSON.parse` on every call —
  a snapshot function must return a referentially stable value when the data hasn't changed;
  `useStoredUser` now caches by the raw string. (3) A collapsed desktop sidebar state, being
  persisted in `localStorage`, was leaking into the mobile drawer and hiding labels there too —
  labels must be hidden with a `lg:hidden` *class*, never a `{!collapsed && ...}` JS conditional,
  since JS has no notion of viewport width. All three verified visually (Playwright screenshots),
  not just by a green build.
- Verified: `npx tsc --noEmit` clean (after `next build` generates route types, per Next.js 16
  typed-routes behavior — this is not an error), `npm run build` succeeds, `eslint` exit 0.
  Not yet exercised against a live backend — Login's `useLogin` calls the real endpoints but no
  environment with a running `ai-service` + real credentials has verified it end-to-end yet.
- **Factory Mapping page shipped (2026-09-09)** — the first "soon"-badged nav item turned into a
  real page, and a genuine user request (not scaffolding): `app/(app)/factory-mapping/page.tsx` +
  `components/three/FactoryMapScene.tsx`, with click-to-place camera markers via raycasting. Marker
  state lives in `hooks/useFactoryMapPoints.ts` (in-memory only — no backend endpoint exists yet to
  persist camera survey points against a project/Edge). Deliberately simple, per the request: no
  FOV cones, no drag-to-rotate, no save/load.
  **Went through three real versions in one session; ended back where it started, improved.**
  v1 rendered the user-supplied `SRT-Layout.pdf` (via `pypdfium2`) as a texture on a flat ground
  plane — build-verified, but the user rejected it on sight ("แค่เอา pdf ไปวางให้เป็น 3d มันไม่ใช่ที่
  ตั้งใจ" — laying the PDF flat isn't a real 3D representation).
  v2, built after the user supplied a real aerial photo of the site as a reference, used
  **Blender** (5.2 LTS, installed locally) to extrude a volumetric massing model — building
  footprints hand-traced from the CAD floor plan, roof materials styled after the aerial photo
  (alternating purple solar-panel strips and plain grey metal roof on the long hall cluster, a
  taller distinct block for the admin building) — exported to `public/factory-map/srt-factory.glb`
  and loaded via `GLTFLoader`. A same-day follow-up then asked for the massing to match the *real*
  layout more precisely rather than hand-traced boxes, with an explicit fallback: revert to the flat
  PDF if that isn't achievable. **Investigated and reverted:** built `extract-footprints.py` (plain
  Python — pypdfium2 + OpenCV, run outside Blender's bundled interpreter, which lacks those
  packages) to trace real rectangles from the drawing via contour detection instead of eyeballing
  them. It technically worked — 58 real rectangles detected, visually confirmed against the source
  — but extruding them produced a *worse* result: this drawing does not distinguish an outer
  building wall from an internal room partition by line weight or layer, so contour detection
  fragmented each hall into a dozen small internal rooms rendered as disconnected cubes, not one
  continuous roof. A gap-closing margin didn't fix it (confirmed by re-rendering) because the
  fragmentation wasn't a line-thickness artifact — those are genuinely separate closed shapes in the
  drawing at the wrong semantic level. Real per-wall fidelity from this specific PDF would need a
  vector-aware CAD parser reading layer/line-style metadata (not available through a flattened
  raster render), not more image-processing tuning — recorded so a future attempt doesn't re-spend
  time on the same approach. Fixed the hand-traced v2 model back and showed it to the user; verdict
  was that it *still* didn't read as the real layout, so — per the fallback stated up front —
  v3 reverts to the flat PDF, this time with the white page background removed (alpha channel
  thresholded from page luminance, smooth falloff at the edge so anti-aliased linework doesn't get a
  jagged cutout) so the plan reads as line art over the dark scene rather than a floating white
  card. `srt-factory.glb`, `build-model.py`, and the extraction pipeline were all deleted — the
  flat, transparent-background `srt-layout.png` is the final asset.
  Two real bugs fixed along the way (both still apply to v3): (1) a lit material
  (`MeshStandardMaterial`) on the flat plan washed out the linework unevenly under directional
  light — a flat technical drawing must render unlit (`MeshBasicMaterial`) at even, full fidelity
  regardless of scene lighting. (2) `eslint-plugin-react-hooks`'s `react-hooks/refs` flagged
  mutating a ref's `.current` synchronously during render (the "keep latest prop in a ref for a
  stable effect" pattern) — fixed by writing the ref inside a `useEffect` instead, which still runs
  before the next user-driven click can read it.
  Verified at every stage: `tsc --noEmit`, `npm run build`, `eslint` exit 0, and visually via
  Playwright screenshots (each version's render, plus clicking to confirm markers land at the
  correct coordinates) — never shipped a version on build-passing alone.

- **Project list page shipped (2026-09-09)** — the sidebar's "Project" item now points to
  `/projects` (was `/dashboard`, the session-proof placeholder; login now redirects to `/projects`
  too). Ported feature-for-feature from `frontend`'s `/index/ai-initiative` page: list, create
  (name/description/task type, with `project_key` derived by slug and retried with a random suffix
  on a 409 collision), delete (with confirm — `hooks/useConfirmDialog.tsx`, a reusable imperative
  confirm built on native `<dialog>`, since this is the first delete-confirm need in v2), a
  client-only "liked" flag (localStorage, matching the original), per-project dataset counts and
  owner names (fetched in the background per card, non-blocking), and a GPU device badge in the
  header. `lib/projectsApi.ts` owns every endpoint/DTO (`GET/POST/DELETE /v1/projects`,
  `GET /v1/projects/{key}/datasets`, `GET /v1/users`, `GET /v1/system/device-info`);
  `hooks/useProjects.ts` orchestrates it. **Caught a real staleness bug while porting**: the
  original frontend's task-type dropdown offered `pose_estimation`, which the backend's
  `CreateProjectInput` enum has never accepted (its value is `pose`) — ai-service's actual enum is
  `object_detection, classification, segmentation, pose, obb`; frontend-v2 uses the correct set and
  also gained `segmentation`, which the original list didn't offer at all.
  The project card was then redesigned per a follow-up request ("design card project ใหม่หน่อย"):
  a left status-accent stripe (color repeats the status badge's meaning in a second, glanceable
  form — never the only signal, the text badge stays) and a per-task-type icon
  (`ScanSearch`/`Tags`/`Shapes`/`PersonStanding`/`Boxes`) replacing the original's plain text-only
  badge.
  **Two more `useSyncExternalStore` snapshot-stability bugs** (same class as `useStoredUser.ts`'s
  original one): (1) `react-hooks/set-state-in-effect` flagged `refresh()`'s `setLoading(true)` —
  its first statement — because it was invoked directly (not from a promise callback) in the mount
  effect; deferred via `Promise.resolve().then(() => void refresh())` so the call happens in a
  microtask, not synchronously in the effect body. (2) The liked-keys store's `getServerSnapshot`
  returned `new Set()` — a fresh object every call — which is exactly the "getSnapshot should be
  cached" infinite-loop bug, just in the server-snapshot function this time, not the client one;
  fixed with a single module-level empty-`Set` constant.
  Verified: `tsc --noEmit`, `npm run build`, `eslint` exit 0, and visually via Playwright with the
  three `aiFetch` calls mocked at the network layer (`page.route`) — no real backend is reachable
  from this environment — checked against 5 projects covering all 3 statuses and all 5 task types,
  the create dialog, and both themes. Not yet checked against the real `ai-service` (mocked
  responses only prove the UI consumes the documented contract correctly, not that the contract
  itself is still accurate).

- **Route guard shipped (2026-09-09)** — `components/auth/RouteGuard.tsx`, wired into
  `app/(app)/layout.tsx` around the whole shell (Navbar + Sidebar + page), not just page content, so
  an unauthenticated visitor never sees a flash of authenticated chrome before the redirect to `/`.
  `/projects` and `/factory-mapping` had no guard at all before this (only their failed API calls
  would have eventually revealed the missing session); `/dashboard`'s own duplicate inline check was
  removed now that the layout covers it. Checks once per visit to the group, not on a fixed interval
  — `frontend`'s original `ProtectedRoute` polled every second, which `UX_UI_EVALUATION.md` flagged
  as unnecessary overhead; a token nearing expiry is still refreshed by `getAccessToken()` itself, and
  a fully revoked session surfaces through `aiFetch`'s own 401 handling in whichever page's data hook
  is active, so a standing poll on top of both would be redundant, not just wasteful.
  **A UX bug caught and fixed before shipping, not after**: the first version re-ran the check (and
  reset to the full-page spinner) on every route change via a `usePathname()` effect dependency —
  since Next.js doesn't remount a layout when navigating between sibling pages in the same group,
  that would have flashed the spinner and unmounted the whole shell on every single internal link
  click. Fixed by checking once on mount with no pathname dependency, which — given that layout
  persistence — already means "once per visit to this route group," not "once ever."
  Same `react-hooks/set-state-in-effect` class of finding as elsewhere in this phase: the first draft
  called `setAuthorized(false)` synchronously at the top of the effect; removed together with the
  pathname-dependency fix above rather than deferred, since the reset was never needed to begin with.
  Verified: `tsc --noEmit`, `npm run build`, `eslint` exit 0, and visually — a Playwright check
  confirmed a browser with no session visiting `/projects` lands on `/` (Login) instead of rendering
  the page, and a browser with a valid session visiting `/factory-mapping` renders normally.

- **Project detail workspace shell shipped (2026-09-09)** — `frontend`'s
  `/index/ai-initiative/[project_key]` equivalent, at `/projects/[projectKey]`. **Deliberate
  structural departure from `frontend`**: the original used horizontal tabs; this uses a
  project-scoped sub-sidebar that *replaces* the global Sidebar's content while inside a project's
  routes (same drill-down pattern as GitHub swapping org nav for repo nav) — a user request, not a
  default choice. `lib/sidebarStore.ts` (Zustand — installed since the original scaffold, unused
  until now) is how a nested layout reaches up and swaps what the parent-rendered `Sidebar` shows:
  Next.js layouts can't pass data upward through props, so `app/(app)/projects/[projectKey]/layout.tsx`
  pushes `{projectKey, projectName}` into the store on mount and clears it on unmount: `Sidebar`
  reads the store and renders `ProjectNav` (10 sections + a "Back to Projects" row) instead of
  `MainNav` whenever it's set. `lib/projectNavigation.ts` defines the 10 sections (only "Overview"
  built so far); each of the other 9 is a real route rendering `ComingSoonSection`, not a disabled
  tab — the routes exist, only the sidebar row into them is inert (`built: false` in the nav item),
  so a direct link still works. Overview (`app/(app)/projects/[projectKey]/page.tsx`) shows the real
  fetched project record (status, task type, department, description, timestamps) via
  `hooks/useProject.ts` (`GET /v1/projects/{key}`, added to `lib/projectsApi.ts`).
  Two real findings fixed before shipping: (1) `@next/next/no-html-link-for-pages` caught a plain
  `<a href="/projects">` in `Navbar.tsx` (there since the `/dashboard` → `/projects` rename, missed
  until this pass's `eslint` run) — switched to `next/link`'s `Link`, restoring client-side
  transitions for that logo click. (2) `useProject.ts` hit the same `react-hooks/set-state-in-effect`
  class as everywhere else this phase (`setLoading(true)`/`setError(null)` synchronous at the top of
  the effect) — fixed with the same microtask-deferral already established in `useProjects.ts`.
  Verified: `tsc --noEmit`, `npm run build` (all 10 section routes present, 9 correctly dynamic
  `ƒ`), `eslint` exit 0, and visually via Playwright with the single-project endpoint mocked —
  confirmed the sidebar swaps on entering a project, a "soon" section's real route still renders
  `ComingSoonSection` on direct navigation (not just a dead sidebar row), and "Back to Projects"
  restores the main nav.

- **Datasets and Labels merged into one section (2026-09-09, user request)** — `frontend` had them
  as separate tabs; the project sub-sidebar now has one "Datasets" entry (`lib/projectNavigation.ts`)
  covering both. Real rationale, not just a shorter nav: a project's Label set
  (`{project_id, name, color}`, project-scoped, confirmed against `frontend`'s `LabelsTab.tsx`)
  exists to annotate dataset images with — managing both in one place (image browser + label
  palette together) matches how an annotator actually uses them, not just a navigation-count
  reduction. `app/(app)/projects/[projectKey]/labels/` was deleted, not left as a dead redirect;
  when Datasets is built, Labels is a sub-view of it, not a page of its own — do not re-split them
  back into separate routes.
  Verified: `tsc --noEmit`, `npm run build` (9 section routes, `/labels` gone), `eslint` exit 0, and
  visually — the sub-sidebar shows 9 items, no `/labels` in the route list, no broken link left
  pointing at it.
- **Datasets section shipped as a real page (2026-09-09)** — the second of 9 remaining "soon"
  sections to ship, and the first two-resource page in `frontend-v2` (dataset list + label palette
  side by side, matching the merge above's rationale: an annotator uses both together). Scope is
  deliberately dataset/label *management* only — create/list/delete a dataset container
  (`lib/datasetsApi.ts`, `hooks/useDatasets.ts`), and the project's shared label palette with
  inline add/rename/recolor/delete (`lib/labelsApi.ts`, `hooks/useLabels.ts`,
  `components/projects/datasets/LabelPalette.tsx`). Uploading images into a dataset and the
  annotation canvas that actually draws boxes with these labels are separate, much larger pieces of
  work, still unbuilt — a dataset row's image count links nowhere yet, deliberately (a dead link
  would be worse than plain text). Two backend behaviors carried into the UI, not glossed over:
  label list *order* is the model's training class-index mapping, so new labels always append
  (never re-sorted, never inserted) — see the comment in `useLabels.ts`'s `create`; and deleting a
  label does not reassign or clean up existing annotations that used it, which the delete-confirm
  copy states plainly rather than implying a safe cascade.
  `lib/projectNavigation.ts`'s "datasets" entry flipped to `built: true`.
  Verified: `tsc --noEmit`, `npm run build`, `eslint` exit 0, and visually via Playwright with
  `GET /v1/projects/{key}` + `/datasets` + `/labels` mocked — dataset list renders with image
  counts and dates, the label palette renders with real swatch colors, and the inline add-label
  form (color picker + name + save/cancel) works.
- **Image upload + annotation canvas shipped (2026-09-10)** — the two pieces the entry above called
  out as still missing, closing out "Datasets" as a complete section. New route
  `/projects/[projectKey]/datasets/[datasetId]`: canvas + right-hand tools panel on top, a
  horizontal thumbnail filmstrip (`components/projects/datasets/ImageFilmstrip.tsx`, replaced the
  earlier left-column `ImageThumbnailGrid` on user request 2026-09-10 so the drawing area gets the
  full page width, capped at `max-w-5xl`) underneath — each thumbnail its own `useImageBlobUrl`
  fetch, `hooks/useDatasetImages.ts`/`lib/imagesApi.ts`; the "Load more" control is a trailing
  button in the strip. Selected image renders in `components/projects/datasets/AnnotationCanvas.tsx`;
  the right panel is label-arm + annotation list. Draw a box by dragging with a label "armed" from the palette; click an
  existing box (on the canvas or in the side list) to select it for deletion. **Deliberately does
  not support resizing/moving an existing box** — draw/select/delete covers real annotation work
  as a first slice; resize handles with min-size clamping is a meaningfully bigger interaction,
  left for a follow-up.
  **The one fact this whole feature had to get right, checked against ai-service source before
  writing any code**: `PUT /v1/images/{id}/annotations` (`save-annotations`) is a **full replace**
  of every annotation on the image, not an append — confirmed by reading
  (**method correction 2026-09-10:** this endpoint is `http.MethodPut`, not POST — the first cut
  sent POST and got a bare 405; the production `frontend` uses PUT. Fixed in `saveAnnotations`.)
  `usecase.SaveAnnotations` calling `repo.ReplaceAnnotations`, and cross-checked against the
  *different*, append-only `AddAnnotations` path the AI pre-label worker uses instead. Every
  mutation in `hooks/useImageAnnotations.ts` (add, delete) therefore sends the *entire* current
  annotation list, never a delta — verified end-to-end, not just read from source and trusted: a
  Playwright run added a new box to an image that already had one, and confirmed via the mocked
  endpoint's captured request body that both boxes were present in the save payload, not just the
  new one (an earlier manual click during the same test run had accidentally started its drag
  *inside* the existing box's rect instead of empty canvas space, which correctly *selected* that
  box instead of drawing a new one under it — the canvas's actual behavior was right; the first
  test attempt's coordinates were wrong, worth recording so a repeat of this test doesn't misread
  the same thing as a bug again).
  A second real fact confirmed before coding, not assumed: `GET /v1/images/{id}/data` does **not**
  get the `?token=` query-param JWT fallback `ai-service`'s auth middleware grants routes ending in
  `/stream` (this route doesn't) — so a plain `<img src="...">` can't authenticate to it. Images are
  fetched via `aiFetch` (which attaches the header) as a blob and shown through an object URL
  (`hooks/useImageBlobUrl.ts`), revoked on cleanup so browsing many images in a session doesn't leak
  blob memory.
  Two more `react-hooks/set-state-in-effect` findings, same class and same fix as everywhere else
  in this phase (`useImageBlobUrl.ts` and `useImageAnnotations.ts` both reset state synchronously on
  an early-return branch) — deferred via the established microtask pattern.
  Verified: `tsc --noEmit`, `npm run build` (new dynamic route present), `eslint` exit 0, and
  end-to-end via Playwright with a real generated JPEG fixture served through the mocked
  `/v1/images/{id}/data` route (not just a JSON stub) — thumbnails render, an existing annotation
  displays at its correct position/color/label, drawing a new box with a different armed label adds
  it alongside the existing one, and the annotation-count badge on the thumbnail reflects it.

- **bbox convention bug fixed (2026-09-10):** the first cut of `AnnotationCanvas.tsx` treated
  `BBox.x/y` as the box's top-left corner. It is not — ai-service stores bbox in **YOLO
  convention**: `x/y` is the box CENTRE (normalized), `w/h` its normalized size. Confirmed against
  `frontend/app/index/training-ai/LabelingTab.tsx` ("normalized YOLO coordinates, with bbox x/y
  representing the centre", and its `b.x*imageWidth - width/2` read / `(l.x + l.width/2)/imageWidth`
  write). Every saved and every displayed box was offset by half its own size. Fix keeps the centre
  form as the canonical wire format (so `useImageAnnotations` and `lib/imagesApi.ts` are unchanged)
  and converts only at the canvas's two boundaries — `toTopLeft` for the SVG `<rect>`, `toCentre`
  for the drag result before `onDraw`. `BBox`'s doc comment now states the convention.
  Visually verified 2026-09-10 in a browser against the running dev server: a throwaway harness
  page rendered the real `AnnotationCanvas` over an 800×600 grid image with green target outlines
  baked at exact pixel rects, and two annotations given in centre coords — the rendered boxes land
  exactly on the baked outlines (a half-size offset would be obvious). Harness deleted after.
- "Load more" wired up (2026-09-10): shows a `Load more (n/total)` button whenever
  `images.length < total`, calling the already-existing `useDatasetImages.loadMore`; a dataset past
  `IMAGES_PAGE_SIZE = 24` images now loads the rest on demand instead of only ever showing the first
  page. Now lives as the trailing button of the filmstrip (see layout note above).
- Filmstrip layout (2026-09-10, user request): image list moved from a left column to a horizontal
  scrolling strip below the canvas — `ImageFilmstrip.tsx` replaces `ImageThumbnailGrid.tsx`
  (deleted). Canvas is now `flex-1` next to the tools panel (was the middle `2fr` of a
  `1fr 2fr 260px` grid), capped `max-w-6xl` so it doesn't run away on ultra-wide monitors.
  **Follow-up fix (2026-09-10):** on a real dataset with many labels (the "Size Mark Detection"
  OCR project has 36: 0–9, A–Z) the tools panel had no width cap and its label palette forced it
  wide in the `lg:flex-row`, starving the canvas column down to a sliver. Fixed: panel wrapped in
  `w-full shrink-0 lg:w-72`, and `AnnotationSidePanel`'s drawing-label palette is now
  `max-h-48 overflow-y-auto` so a long label set scrolls instead of pushing the annotation list
  off-screen. Verified: `tsc`, clean build, `eslint` exit 0, and a browser harness with 36 labels
  and no image selected — canvas column fills its space, panel holds 288px, palette scrolls.
- **Save error surfacing (2026-09-10):** drawing a box surfaced `Failed to execute 'json' on
  'Response': Unexpected end of JSON input` — `saveAnnotations` called `res.json()` *before* the
  `res.ok` check, so any empty-body response (a bare 500 from chi's panic-recoverer, a gateway
  502/504, a 204) threw that instead of a real message. Added `readJsonBody()` (reads text,
  tolerates empty / non-JSON), and `saveAnnotations` now throws `Failed to save annotations:
  <detail>` / `... (HTTP <status>)`. Also: the POST response has no resolved `label_name`, so
  `useImageAnnotations.persist` now re-GETs after a save instead of trusting the echo — fixes new
  boxes showing as "Unlabeled" until reload. **Root cause found:** the legible error read
  `HTTP 405` — `saveAnnotations` was sending `POST` but the endpoint is `PUT` (see method
  correction above). Fixed.
- **Label picker on draw (2026-09-10, user request):** releasing a drawn box no longer auto-assigns
  the armed label — instead a small popover opens anchored to the box with a filter `<input>`
  (autofocus, case-insensitive contains) + the label list (swatch + name, scrollable, armed label
  pre-highlighted) + a "No label" row. Click a row to assign and persist; Esc or click-away
  discards the box. `AnnotationCanvas` gained `pending` state (top-left rect held after pointer-up)
  and `onDraw` is now `(bbox, labelId)`. Verified end-to-end against a production build in a browser
  (dev-mode hydration is unreliable through the containerised browser + cross-net HMR — used
  `next start` on :3100): drew a box → popover opened → typed to filter → clicked a label → the
  annotation committed with the right `label_id`/`label_name` and bbox in centre convention
  (x=0.37,y=0.43 from a 0.22–0.52 / 0.28–0.58 drag); a second box + Esc discarded it (count stayed 1).
  Follow-up: on the real page the popover's filter input was clipped — the canvas container's
  `overflow-hidden` cut it off. Removed that (boxes are coordinate-clamped so they never overflow;
  the `<img>` now carries the `rounded-box` corners itself) and made the popover default to opening
  *below* the box, flipping above only when the box sits past 72% of the image height. Re-verified
  against a production build — input fully visible for a box drawn near the top edge.
- **Add Media dialog — video + Edge-camera capture (2026-09-10, user request "video/stream หายไป"):**
  the old `frontend` DatasetsTab had three ways to add frames (image / video-frame / Edge camera);
  v2 only had plain image upload. Rebuilt as one `AddMediaDialog` (replaces `ImageUploadButton`,
  deleted) with three tabs, all staging JPEG/image `File`s into one tray that uploads together via
  the existing `useDatasetImages.upload` (`POST /v1/datasets/{id}/images/upload`):
  - **Image files** — multi-file picker.
  - **Video frames** (`VideoFrameCapture.tsx`) — load a local video, scrub, "Capture frame" draws
    `<video>`→canvas→`toBlob`. Fully client-side, no backend.
  - **Edge camera** (`EdgeCameraCapture.tsx`) — WebRTC live preview of a project Edge camera, then
    capture a frame. Ported from `frontend`: `lib/cameraCaptureApi.ts` (trimmed to live-session
    signal exchange — no AI-overlay / server frame-poll paths), `hooks/useCameraLivePreview.ts`
    (overlay stripped), and `lib/edgeCamerasApi.ts` (`listEdges`+`getEdge`→flatten enabled cameras).
    Backend: `POST /v1/projects/{key}/cameras/{id}/live-sessions` + `/signals` long-poll
    (`live_preview_handler.go`).
  Verified against a production build: dialog opens, all three tabs switch and render, image tab
  stages a file → "Add N to dataset" hands the `File[]` to the parent and closes; the Edge-camera
  tab degrades cleanly (shows a load error) with no backend reachable — its live path needs the
  authenticated app to list cameras.

**Left (everything feature-facing):**
- ~~Resizing/moving an existing annotation box~~ **shipped 2026-09-10.** A selected box gets an HTML
  overlay (so handles stay square under the SVG's `preserveAspectRatio="none"`): a full-box move
  surface + 8 resize handles (4 corners, 4 edge midpoints, each with its matching resize cursor).
  Drag the body to move, a handle to resize; `w`/`h` clamped to `MIN_BOX_FRACTION` (no inversion),
  the rect kept inside `[0,1]`. Commits on pointer-up via a new `useImageAnnotations.updateBox`
  (full-list replace, label untouched) → `AnnotationCanvas` `onUpdateBox` prop. Verified against a
  production build: SE-handle drag from centre→(0.7,0.75) produced bbox `{0.5, 0.525, 0.4, 0.45}`
  (centre convention, exact); a body drag of (−0.15,−0.125) produced `{0.35, 0.4, 0.4, 0.45}`;
  slamming a handle past the opposite corner clamped to `w=h=0.010` without flipping.
- **Train-model card (2026-09-10, user request):** `TrainModelCard.tsx` under the Annotations panel.
  Routes to the project's model-training section (`projectSectionPath(projectKey, "models")` — that
  page is still `ComingSoonSection`, the card just gets you there). Warns when any *loaded* image
  still has `annotation_count === 0`; a background image legitimately has none, so there's a
  per-image "This image has no objects — skip" (marks the selected image background) and a bulk
  "Skip all N as background", both reversible ("Marked as background — undo"). "Background" is
  client-only (`hooks/useBackgroundImages.ts`, localStorage keyed `tianyan:v2:bg-images:<datasetId>`,
  `useSyncExternalStore` cached-snapshot pattern) — ai-service has **no reviewed/negative-sample
  flag on an image**, so this can't be shared across users/devices; the count is also only over
  loaded images (the card says so when `images.length < total`). Verified against a production
  build: skip drops the count, hitting 0 flips the card from amber "N have no annotation yet" +
  "Go to training anyway" to green "all annotated or marked background" + "Go to training"; undo
  restores it; the set persists in localStorage (`["img2","img3"]`); link href `/projects/demo/models`.
- **Auto-label brought back (2026-09-10, user: "ปุ่ม auto label หายไป"):** `frontend`'s DatasetsTab
  "Auto-label Dataset" had no v2 equivalent. Rebuilt as `AutoLabelDialog.tsx` (button beside "Add
  media" in the dataset header): pick a model version + a confidence threshold (0.1–0.95 slider,
  default 0.5), then a `predict` job with `save_annotations: true` is queued
  (`POST /v1/projects/{key}/jobs`) and **polled** to completion (`GET /v1/jobs/{id}` every 2s — the
  `/stream` WebSocket exists but polling is gateway-proof and the backend documents it for progress
  bars). On `completed` the dialog refetches the image list (`useDatasetImages.refresh`) and the
  open image's annotations (new `useImageAnnotations.reload`, a `reloadKey` bump on the fetch
  effect). New modules: `lib/modelsApi.ts` (`listModelVersions`), `lib/jobsApi.ts`
  (`createAutoLabelJob`/`getJob`), `hooks/useAutoLabel.ts` (plain `while` poll loop — a
  self-referencing `useCallback` trips `react-hooks/immutability`). Verified against a production
  build with mocked routes: models load into the select, Start queues the job, the bar advances
  ("Auto-labeling 30%"), and on `completed` `onComplete` fires once and the dialog closes.
  **Known backend limitation — see Phase 3 TICKET AL-01:** the pre-label write path is append-only
  with no de-dup, so re-running auto-label stacks duplicate boxes. The dialog does not yet warn or
  offer "replace previous"; fixing that needs an `ai-service`/`ai-worker` change first.
- The Edge-camera capture tab's WebRTC live path is unverified against a real Edge (no reachable
  Edge/camera in this environment) — the signaling port compiles and the no-backend path degrades
  cleanly, but a real start-live → capture round-trip still needs checking on a deployment with an
  online Edge camera. The old frontend's direct raw-`rtsp://`-URL mode was dead code (`{false && …}`)
  and was deliberately not ported.
- **All 9 project-detail sections are now `built: true`** (Overview, Datasets, Model Versions,
  Workflow*, Edge, Event History, Dashboards, Members, Live Monitor). *Workflow is the list/create
  shell only — its visual editor is `TICKET WF-EDITOR-01`.
  **Live Monitor shipped 2026-09-10** (`live.built = true`): pick a Workflow deployment (from
  `GET /v1/projects/{key}/workflow-deployments`, joined to its Edge via `useProjectEdges` for a
  readable label), pick one of that Edge's cameras, Raw / AI-overlay toggle, Start/Stop. WebRTC
  video comes through `hooks/useCameraLivePreview.ts` — which was **un-stripped for this**: `mode`
  + `deployment_id` restored on `startLive`/`createLiveSession`, and the `overlay` signal
  (`LiveOverlayMetadata` = objects + zones) is handled again and returned. AI mode draws detection
  boxes + zone polygons as a `viewBox="0 0 1 1"` SVG over the `<video>` (normalized coords). Only
  a `running` deployment can start. `LiveMonitorView` is keyed by `deployment.id` so switching
  tears the session down. **Not ported** (deliberate, keeps it bounded): parsing the published
  Workflow version's `definition_json` to (a) filter the camera list to just the workflow's cameras
  and (b) render zones immediately from the definition — zones here come from the runtime overlay
  metadata only. New: `lib/deploymentsApi.ts`, `hooks/useDeployments.ts`,
  `components/projects/live/LiveMonitorView.tsx`; `lib/cameraCaptureApi.ts` +
  `hooks/useCameraLivePreview.ts` extended. Verified: `tsc`, clean `npm run build` (route present),
  `eslint` exit 0 — the WebRTC path itself is still unverified against a real online Edge (same
  caveat as the dataset Edge-camera capture tab). Browser check skipped (MCP browser server down
  all session).
  **Dashboards shipped 2026-09-10** (`dashboards.built = true`). Full port of `frontend`'s
  ProjectDashboardsTab: dashboard CRUD (`GET/POST/PUT/DELETE /v1/projects/{key}/dashboards`), a
  widget grid on a 12-col layout, and a `WidgetConfigDialog` (type kpi/line/bar/pie/table/
  latest_evidence · event_type from the catalog · measure + measure_field · dimension/time_bucket ·
  one optional filter · width). Analytic widgets query `POST .../events/analytics`; feed widgets
  reuse `listEvents`/`listEventEvidence`. **Chart lib chosen: `recharts@3.10.1`** (React-19-ready,
  same as the old frontend, one dep to also cover the deferred per-epoch training-metrics graph).
  `DashboardView` is keyed by `dashboard.id` in the page so it remounts with a fresh draft on
  selection change — sidesteps prop→state sync. Two widget fetch effects use the microtask-defer
  pattern for `react-hooks/set-state-in-effect`. New: `lib/dashboardsApi.ts`, `hooks/useDashboards.ts`,
  `components/projects/dashboards/{AnalyticsWidget,EventFeedWidget,DashboardWidgetCard,WidgetConfigDialog,CreateDashboardDialog,DashboardView}.tsx`;
  `lib/eventsApi.ts` gained `EventField`/`fields` on the catalog entry. Deferred: drag-reorder
  widgets, per-widget "view events" drill-down. Verified: `tsc`, clean `npm run build` (route
  present, recharts bundled), `eslint` exit 0 — browser check still skipped (MCP browser server
  down all session).
  **Event History shipped 2026-09-10** (`events.built = true`): `GET /v1/projects/{key}/events`
  (paginated `data`/`total`/`limit`/`offset`, 25/page) in a daisyUI `table` — columns type /
  occurred / camera / edge / tool_key / schema_version / persistence_mode badge. Filter bar:
  event_type (from `GET .../events/catalog`), edge (from `useProjectEdges`), camera_key (exact,
  commits on blur/Enter not per keystroke). Row expands to its evidence
  (`GET .../events/{id}/evidence` — presigned snapshot `<img>` / clip `<video>` URLs, used
  directly) and payload JSON (present only for `full_payload` contracts). New: `lib/eventsApi.ts`,
  `hooks/useEvents.ts`, `components/projects/events/{EventRow,EventFilters}.tsx`. This is the first
  real table in v2 — kept it page-local rather than abstracting a shared `<DataTable>` prematurely;
  extract one once Dashboards/Live Monitor show what's actually common. Verified: `tsc`, clean
  `npm run build` (route present), `eslint` exit 0 — browser check still skipped (MCP browser
  server down all session).
  **Workflow — list/create shell shipped 2026-09-10** (`workflow.built = true`, user chose this
  scope over a full editor port). `GET`/`POST /v1/projects/{key}/workflows` is *all* the backend
  exposes to the frontend — no delete/rename — so the page only lists (name / workflow_key /
  best-effort node count from `draft_json` / status badge / updated date) and creates (name →
  slugified key, 409-retry-with-suffix like `createProject`). A row links to
  `/projects/[key]/workflow/[workflowKey]` — **`TICKET WF-EDITOR-01`**, a redesigned multi-slice
  build of the editor.
  - **Course correction 2026-09-10:** a first Slice 1 built the *old* React Flow node-canvas — but
    upstream commit `ad71ef0` (Jul 2026, "replace Workflow canvas with a Quick Setup stepper")
    **removed the canvas entirely**; the current UX is a **linear node list + one Python file**
    (Node Setup tab · Generate Code tab · Deploy Status tab · Review & Deploy dialog). The canvas
    version was scrapped, `@xyflow/react` dropped, and `lib/workflowEditor/types.ts` given local
    `FlowNode`/`FlowEdge` shims instead of xyflow types. `definition.ts` stays (still the
    parse/serialize runtime contract — `draft_json` keeps `nodes`/`edges`).
  - **Authoring half shipped 2026-09-10** (`workflow` sub-nav `built`, editor route live):
    - **Node Setup tab** — accordion of tool nodes (Camera / Model / Event **seeded** on first
      load if absent, first one auto-expands), "Add node" from `GET /v1/workflow-tools`.
      Per-tool config: **Camera** = connection mode (edge_camera / direct_rtsp) → edge + camera
      `<select>` (from `useProjectEdges`) or rtsp_url + transport, plus a **visual zone (ROI)
      editor**: "Capture frame" grabs one throwaway snapshot
      (`POST cameras/{id}/capture-requests` kind=snapshot, polled — `hooks/useCameraSnapshot.ts`,
      60s presigned `image_url`) and you click the frame to add polygon vertices to the active zone
      (`ZoneEditor.tsx`, points normalized 0–1, per-zone name/color/undo/clear/delete). Direct-RTSP
      cameras can't snapshot (no Edge) so those zones stay point-entry only.
      **Event** = event_type / schema_version / persistence_mode / retention_days +
      payload-JSON-schema textarea (parse-on-valid); everything else = `GenericConfig`
      (JSON-schema form — enough for Model, whose schema is all primitives). If the tool registry
      request fails it now shows a header error + per-node warning instead of empty accordions.
    - **Generate Code tab** — one `main.py` (plain monospace `<textarea>` with tab-indent; a
      syntax editor is later polish), "Describe the event logic" → **Generate logic**
      (`POST .../quick-setup/generate-code`, server-validated), Insert template, and an
      AI-coding-guide dialog with a copyable prompt built from the configured Model nodes.
    - **Save draft** — `PUT .../draft`, optimistic lock on `updated_at` (409 → "changed
      elsewhere"). Packages / edges in `draft_json` round-trip untouched.
    New: `hooks/useWorkflowEditor.ts` (node-list, not graph), `lib/workflowApi.ts`
    (+`getWorkflow`/`saveWorkflowDraft`/`listWorkflowTools`/`generateQuickSetupCode`),
    `lib/workflowEditor/{types,definition}.ts`,
    `components/projects/workflow/editor/{NodeSetupTab,GenerateCodeTab,GenericConfig,toolIcon}.tsx`,
    the editor route page. Verified: `tsc`, clean `npm run build` (route present), `eslint` exit 0
    — browser check skipped (MCP browser server down all session).
  - **Per-tool panels shipped 2026-09-10:** `CameraConfig` (mode → edge/camera selects or
    rtsp_url + transport/fps/reconnect, and a `ZoneEditor` — per-zone canvas over the live WebRTC
    frame, `useCameraLivePreview`, with dwell + `entry`/`occupancy` trigger, default box polygon,
    Full/Center presets, numbered vertices; direct-RTSP falls back to point-entry).
    `EventConfig` (event_type / schema_version / persistence / retention + payload-JSON-schema
    textarea). `ModelConfig` **rebuilt 2026-09-17** ("หน้า node setup ตรง node Model เอามาไม่ครบนะ",
    with a screenshot of the real panel) — the 2026-09-10 version was a shallow port (a
    `model_version_id` select + whatever `GenericConfig` happened to render from the tool's raw
    schema), missing the actual `ModelToolProperties.tsx` contract entirely: Pipeline
    Stage (primary/secondary — a Workflow has exactly one primary model, up to three secondary),
    read-only Model Classes loaded from the selected version's `output_metadata.class_names`,
    Model Task (locked to Object Detection on the primary node), a Model `<select>` keyed
    `model_key` (not `model_version_id` — a real field-name bug in the old port, not just missing
    UI) with a "Latest version (auto-updates)" option alongside pinned versions, secondary-only
    trigger fields (Triggered By Model — a `<select>` of sibling primary-model nodes, which needed
    `NodeSetupTab` to start passing `nodes`/`nodeKey` down where it hadn't before; Trigger Classes;
    Activation Window), confidence/IoU/max-detections thresholds (max-detections capped at 10 for
    pose vs 1000 for detect), and object tracking (ByteTrack) with min-consecutive-frames +
    confidence-smoothing, shown only on a primary node with tracking on. Ported field-for-field
    from the 263-line original this time, not reconstructed from the tool's JSON schema. Everything
    else besides Camera/Event/Model still stays on generic `GenericConfig`.
  - **Review & Deploy shipped 2026-09-10:** `DeployDialog` — publish the current definition as an
    immutable version (`POST .../versions`, saves the draft first if dirty) or pick an existing one
    (`listWorkflowVersions`), select an Edge, bind each `edge_camera` node to one of that Edge's
    cameras, then `POST .../workflow-deployments` with
    `parameter_values = { "<nodeKey>.camera_key": "<key>" }` (the shape the old WorkflowTab uses).
    Ends on a "deployment queued" confirmation pointing at Live Monitor / Edge for progress.
    New this pass: `components/projects/workflow/editor/{CameraConfig,EventConfig,ModelConfig,ZoneEditor,DeployDialog}.tsx`,
    `lib/workflowApi.ts` (+`publishWorkflowVersion`/`listWorkflowVersions`/`createDeployment`),
    `useWorkflowEditor` gained `serialize()`.
  - **Pre-deploy class-name check shipped 2026-09-17** ("เช็ค model classes กับ main.py ว่าชื่อ
    class name ตรงกันไหม แล้วทำการแจ้งเตือน"): opening `DeployDialog` now cross-checks `main.py`
    against every configured Model node's real class list and shows a non-blocking warning banner
    for any mismatch — the common real bug this catches is a model that got swapped/retrained with
    different class names while `event.class_name != "old_name"` in the code still references the
    old one, silently making that branch permanently true or false. New
    `lib/workflowEditor/classCheck.ts`: `resolveModelVersion`/`resolveModelClassNames` (the same
    "pinned `model_key`, else highest `version_num` for the node's task" resolution `ModelConfig`
    itself uses — factored out so both stay in sync, and `ModelConfig.tsx` now calls the shared
    helper instead of carrying its own copy), `extractReferencedClassNames` (a regex over `main.py`
    for `class_name == "x"` / `!= 'x'` comparisons in either operand order — a heuristic over
    source text, not a real Python parse, so it says nothing about dynamically-built names and can
    flag intentionally-dead defensive code as a false positive), `findUnknownClassNames` (the diff
    against every Model node's resolved classes, deduplicated). `DeployDialog` gained a `codeSource`
    prop (threaded from the page's `editor.codeSource`) and runs the check when the dialog opens,
    alongside its existing version-list fetch — best-effort, a failure to compute it doesn't block
    opening the dialog or deploying. Deliberately non-blocking: a name this misses or a name this
    wrongly flags are both realistic outcomes of a text-regex heuristic, so it's a heads-up to
    confirm, not a hard validation gate — DeployDialog still has no real pre-deploy `validate()`
    call at all (a pre-existing gap noted earlier this phase, not touched here).
  - **Camera-binding auto-select shipped 2026-09-17**, after confirming with the user that
    per-node camera binding is the correct design (matches `frontend`'s own `WorkflowDeployDialog`
    exactly — checked before changing anything, no "apply to every connected camera" shortcut
    exists there either, and can't: a Workflow can have more than one Camera node with distinct
    zone/ROI config tied to a specific physical camera's field of view, and one Edge can run
    multiple deployments sharing its camera pool, so "every camera on the Edge" is never a safe
    default). Narrow, deliberately conservative convenience on top of that design: selecting an
    Edge now auto-fills the binding only when there is exactly one Camera node **and** exactly one
    enabled camera on that Edge — the one case where the mapping isn't actually a choice. Any other
    shape (more than one Camera node, or more than one candidate camera) stays fully manual, since
    which node maps to which physical camera isn't guessable from count alone.
  - **Version step rebuilt to auto-publish, 2026-09-17** ("ทำไมไม่ได้ new version workflow ให้ละ
    ทำไมให้เลือก version เดิม" — a real UX gap, not a bug report on the class-name check raised
    just before it). The previous version of this dialog required a manual "Publish current"
    click and defaulted the version `<select>` to whatever the latest *existing* published version
    happened to be — which could be stale relative to unsaved or unpublished edits, exactly what
    the user was hitting. Read `frontend`'s real `openDeploy()`
    (`app/index/ai-initiative/WorkflowTab.tsx`) before rebuilding rather than guessing again: the
    production flow (1) validates the current definition (`POST .../validate`) and aborts with the
    error if invalid, (2) saves the draft if dirty, (3) compares the latest published version's
    `definition_json` against the current definition and **publishes a new version automatically**
    whenever they differ (or the draft was dirty) — with an automatic change note, no user input —
    and (4) shows the version as a **disabled**, informational `<select>` ("prepared
    automatically"), never something the user picks. Ported that contract exactly; the interaction
    around a validation failure is redesigned to an inline error banner instead of closing the
    dialog and firing a native alert, matching this app's own established pattern elsewhere (kept
    behavior, changed presentation, per this phase's "redesign, don't 1:1 port" preference).
    Re-added `validateWorkflowDefinition` and a `definition_json` field on `WorkflowVersion` to
    `lib/workflowApi.ts` — **`validate` had been deleted by mistake** when the Packages tab was
    removed two days earlier; it has nothing to do with Packages, it's load-bearing for Deploy, and
    removing it silently broke this exact flow until now. `DeployDialog` gained a `preparing` state
    (distinct from `busy`, which is only the final Deploy click) showing a spinner while
    validate/save/publish/class-check run in sequence when the dialog opens.
  - **Real bug found and fixed via the validate check above, 2026-09-17:** turning validate on
    immediately surfaced `"edges: tool node is not connected to the main node and will not be
    injected into runtime"` for every tool node in a real workflow. Traced into
    `ai-service/internal/handler/http/workflow_handler.go`'s `unconnected_tool` check: it requires
    an edge `{source: <tool node id>, target: main}` for every tool node, a requirement carried
    over unchanged from the canvas era. Checked `frontend`'s real `addTool`
    (`WorkflowTab.tsx`) and its `definition.ts`'s `toApiWorkflowDefinition` — **neither one ever
    creates this edge**; only `edges` already present in a loaded draft (i.e. hand-drawn on the
    old, now-removed canvas) survive the round-trip. So this is a genuine, pre-existing gap in
    production `frontend` itself, not something introduced by porting: any tool node added through
    the current node-list UI, in *either* frontend, has no way for the author to satisfy this
    requirement, because there's no canvas left to draw the edge on. Fixed in `frontend-v2` at the
    serialization boundary rather than leaving it broken to match: `toApiWorkflowDefinition`
    (`lib/workflowEditor/definition.ts`) now synthesizes the missing `tool → main` edge for every
    tool node that doesn't already have one, preserving any edges that do already exist (e.g.
    carried forward from a workflow drawn on the old canvas) untouched — the node-list UX has no
    concept of an "unwired" tool node to begin with, every configured one is implicitly wired to
    main, so the synthesis just makes the wire format say what the UI already means. `frontend`
    still has this bug; not touched (out of scope — a `frontend-v2`-only fix at the point this
    contract is produced).
  - **All 3 deferred slices shipped 2026-09-15** on explicit direction ("ทำ 1,2 ให้เสร็จก่อน"),
    turning the editor from 3 tabs into 4 (Node Setup / Generate Code / Packages / Deploy Status).
    - ~~**Packages + validate:**~~ **removed same day** ("packages เอาออก เราไม่ได้ใช้แล้ว" — not a
      bug, a direction change once the user saw it live). Had gained
      `components/projects/workflow/editor/PackagesTab.tsx` (debounced package search, add/remove,
      "Check dependencies" resolve, standalone Validate) and `lib/workflowApi.ts`
      `validateWorkflowDefinition`/`searchPythonPackages`/`addWorkflowPackage`/
      `removeWorkflowPackage`/`resolveWorkflowPackages` — all deleted again; `useWorkflowEditor`'s
      `runtime` moved back from real state into the `restRef` ref (nothing in the UI mutates it now,
      so it just round-trips through `draft_json` untouched, same shape as before this slice). The
      editor is back to 3 tabs. Worth keeping on record: the original's own Packages dialog
      (`packagesOpen` state in `frontend`'s `WorkflowTab.tsx`) has no button anywhere that opens it
      either — dead code there too — so this isn't a parity regression, `frontend` doesn't
      meaningfully offer it either.
      **Correction (2026-09-17):** deleting `validateWorkflowDefinition` here was a mistake —
      it is a separate, load-bearing contract (`POST .../validate`) that the real Deploy flow
      depends on, unrelated to Packages; removing it silently broke Deploy's version-preparation
      step until the fix two entries below. Re-added.
    - **Monaco editor:** `@monaco-editor/react` installed (the one new npm dependency this pass —
      a network/proxy hiccup blocked the first two install attempts with a transient 407, resolved
      on retry without any workaround). `GenerateCodeTab`'s `main.py` textarea is now a real
      Python-mode Monaco instance, theme-synced to `useTheme()` (`vs-dark`/`light`), replacing the
      manual "Tab inserts 4 spaces" keydown handler with Monaco's own indentation.
    - **Live deploy-status timeline:** new `lib/deploymentStatusStream.ts` (ported from
      `frontend/lib/deploymentStatusStream.ts` — a `WebSocket` with exponential-backoff reconnect,
      authenticated via a one-time ticket since a socket can't carry an `Authorization` header);
      `getStreamTicket` (`POST /v1/auth/stream-ticket`) was missing from `frontend-v2/lib/aiAuth.ts`
      entirely and had to be ported now, first real gap found in that "ported verbatim" claim.
      `components/projects/workflow/editor/DeploymentStatusView.tsx` (progress bar + 3-step
      Queued/Deploying/Ready stepper + a live scrolling terminal of raw install/runtime events) and
      `DeployStatusTab.tsx` (deployment list sidebar, auto-selecting the newest still-converging
      one, Stop with a confirm `Dialog`) + `hooks/useDeploymentStatusTab.ts` (5s poll, scoped to
      this Workflow's own versions since `/workflow-deployments` is project-wide) +
      `lib/deploymentsApi.ts` gained `stopDeployment`.
    Verified: `tsc`, clean `npm run build` (route present), `eslint .` exit 0 across every file in
    this pass — browser check still skipped (MCP browser server down this session; CORS blocker
    also still unresolved on the backend side per the user's own plan to fix it separately), so the
    WebSocket stream itself is unexercised against a live Edge.
  New (shell): `hooks/useWorkflows.ts`, `components/projects/workflow/CreateWorkflowDialog.tsx`,
  the list route page.
  **Edge shipped 2026-09-10** (`edge.built = true`): **read-only monitoring**, matching
  `frontend`'s EdgeTab — assign/register/rotate/delete are the admin Edge Registry's job, not this
  section. Card grid of `GET /v1/projects/{key}/edges` enriched per-edge with
  `GET .../edges/{edge_key}` for the redacted camera list; polls every 12s (`useProjectEdges`).
  Each card: name / edge_key / Online·Offline / device_type + agent version / platform / last
  heartbeat / host + CPU·RAM·GPU·temp chips (from `last_heartbeat_meta`, which arrives as
  object|JSON-string|base64-JSON — `decodeHeartbeatMeta`) / tool-health integrations / camera
  key+status list. `EdgePropertiesDialog` shows the enrollment reference (Server URL, Project Key,
  Edge Name, Edge Key — copy buttons) with the token masked (write-only). New:
  `lib/projectEdgesApi.ts`, `hooks/useProjectEdges.ts`,
  `components/projects/edge/{EdgeCard,EdgePropertiesDialog}.tsx`. Lint note: the properties
  dialog's `window.location.origin` seed is a lazy `useState` initializer, not an effect
  (`react-hooks/set-state-in-effect`) — safe since RouteGuard blocks SSR of the `(app)` tree.
  Verified: `tsc`, clean `npm run build` (route present), `eslint` exit 0 — browser check still
  skipped (MCP browser server down all session).
  **Members shipped 2026-09-10** (`members.built = true`): list of `GET /v1/projects/{key}/members`
  (avatar initials / name / employee_id / Owner·Member badge + role `<select>` + remove), an
  `AddMemberDialog` that adds by **employee_id** (`POST .../members`, backend resolves it to an
  active account), inline role change (`PATCH .../members/{user_id}`) and confirm-then-remove
  (`DELETE`). All mutations are owner/admin-only server-side — a 403 shows as an inline error, no
  client-side gating. New: `lib/projectMembersApi.ts`, `hooks/useProjectMembers.ts`,
  `components/projects/members/{MemberRow,AddMemberDialog}.tsx`. Used a list-row layout, not a data
  table (3 fields + 2 actions) — the shared daisyUI data-table pattern is still deferred to a
  denser section (Event History / Edge). Verified: `tsc`, clean `npm run build` (route present),
  `eslint` exit 0 — browser check still skipped (MCP browser server down this session); mirrors the
  proven `useDatasets`/`CreateDatasetDialog`/`DatasetList`/`useConfirmDialog` patterns.
  **Model Versions shipped 2026-09-10** (`projectNavItems` `models.built = true`): card grid of
  `GET /v1/projects/{key}/models` (name / Trained·Pretrained badge / version + date + task_type /
  up to 6 metric tiles decoded from the object|JSON-string|base64-JSON `metrics` field via
  `decodeMetrics`, ported verbatim from `frontend`'s ModelVersionsTab), client-paginated at 12.
  `ImportModelDialog` (multipart `.pt` + name + detect/pose + comma class names →
  `POST .../models/import`), `StartTrainingDialog` (dataset + epochs + `n/s/m/l/x` →
  `train_detect` job, polled to completion), and a read-only `TrainingJobsList` of `train*` jobs
  from `GET /v1/projects/{key}/jobs`. The auto-label poll loop was extracted to
  `hooks/useJobProgress.ts` (`run(createJobThunk)`) and now backs both `useAutoLabel` and the
  training dialog. New: `lib/modelsApi.ts` (extended), `lib/jobsApi.ts` (`createTrainingJob`,
  `listJobs`, `ModelSize`), `hooks/useModelVersions.ts`, `hooks/useTrainingJobs.ts`,
  `components/projects/models/*`. Deferred: live training-log tail, per-epoch metric graph/modal,
  version detail page, multi-version compare, promote/archive/rollback, deploy-from-here.
  Verified: `tsc`, clean `npm run build` (route present), `eslint` exit 0 — browser check skipped
  this round (the MCP browser server dropped mid-session); all pieces reuse patterns already
  live-verified (`useJobProgress` via the auto-label run, native-dialog + multipart via AddMedia).
- **All 8 of the original main-sidebar items now have real pages ("soon" badge fully retired).**
  **Release Management shipped 2026-09-15** (`navItems` `release.built = true`, the last of the 8):
  unlike every other page ported this phase, confirmed by reading the full 649-line original that
  it has **zero backend calls** — every number (alarm triggers, downtime, deploy heatmap, AI alarm
  detail log) comes from a seeded deterministic PRNG (`buildMockAlarms`/`buildMockDowntime`/
  `buildMockWeeks`/`buildMockAlarmDetails`); `ai-service` has no alarm/downtime/deploy-history
  endpoint. Flagged this to the user before touching it (asked whether to port the mock UI as-is,
  ship an honest placeholder, or scope a real backend contract first); user said port it for now
  ("เอามาไว้ก่อนก็ได้"). New: `lib/releaseMock.ts` (generators ported verbatim, header comment
  states plainly this is placeholder data — do not wire to a real endpoint without checking a
  contract first, since none exists), `components/release/{AlarmChart,DowntimeChart,
  DeployHeatmap,AlarmDetailTable}.tsx` — stacked-bar + area-chart via `recharts` (reused from the
  Dashboards work) with theme-token `contentStyle`/`stroke`/`fill` (`var(--color-error)` etc.,
  same convention as the Monitoring page) instead of the original's literal hex; the deploy heatmap
  keeps GitHub's own green scale on purpose (recognizable regardless of theme) rather than
  restyling it to the brand palette. No `AdminGuard` — original used a plain `ProtectedRoute`, not
  `requireSystemAdmin`, and `navItems`' `/release` entry has no `adminOnly` either. Caught and fixed
  a `react-hooks/immutability` violation in the month-label computation (a `let` mutated inside a
  `.map` callback survived a naive `useMemo` wrap — needed an actual `reduce` with an accumulator,
  not just relocating the mutation into a memo). Verified: `tsc`, clean `npm run build` (route
  present, static), `eslint .` exit 0 — browser check still skipped (MCP browser server down this
  session; CORS/origin-allowlist login blocker also still unresolved on the backend side per the
  user's own plan to fix it separately).
  **Project & Edge Monitoring shipped 2026-09-15** (`navItems` `monitoring.built = true`): unlike
  the deprecated Workflow canvas earlier this session, `git log -- app/index/monitoring/page.tsx`
  confirmed this React Flow "Big Picture" topology editor is still the live design — checked before
  porting this time rather than assumed. User explicitly chose full parity over a simplified/static
  alternative (asked via AskUserQuestion given the scope). Reinstalled `@xyflow/react@^12.10.0`
  (uninstalled after the earlier Workflow-canvas course-correction). Ported: drag-drop asset palette
  (server/switch/hub/ups/access-point/gateway/edge/camera + resizable project-zone boxes), animated
  `PipelineEdge` (per-edge protocol/data-type/line-style/pattern/animation-speed, SVG
  `animateMotion` packet particles, forward/reverse/bidirectional), live status color-coding for
  Edge/Camera-mapped nodes, edit/monitor mode toggle, fullscreen, right-click "Go to Project" on a
  mapped Edge node, localStorage persistence (own `tianyan-v2-*` key, migrates forward from the
  `frontend` key on first load so a diagram drawn there isn't lost pre-cutover). New:
  `lib/monitoringDiagram.ts` (types/constants/storage), `hooks/useMonitoringFleet.ts` (reuses
  `listRegistryEdges` from the Edge Registry work instead of a second fleet API — no new endpoint
  needed), `hooks/useMonitoringDiagram.ts` (React Flow's own `useNodesState`/`useEdgesState`, not
  plain `useState` — they handle the drag/resize/selection deltas React Flow emits),
  `components/monitoring/{AssetPalette,PropertiesPanel,assetIcon,nodes/{AssetNode,ZoneNode},edges/PipelineEdge}.tsx`.
  Redesigned node/edge colors to resolve through daisyUI CSS variables (`var(--color-success)`
  etc.) instead of the original's literal hex, so both `tianyan-dark`/`tianyan-light` render
  correctly — the one deliberate visual departure from the port. Fifth `AdminGuard` page. Verified:
  `tsc`, clean `npm run build` (route present, static), `eslint .` exit 0 on first pass — browser
  check still skipped (MCP browser server down this session; CORS/origin-allowlist login blocker
  also still unresolved on the backend side per the user's own plan to fix it separately).
  **Python Package Registry shipped 2026-09-15** (`navItems` `admin/python-packages.built = true`,
  fourth `AdminGuard` page): ported the `/admin/python-packages*` + `/admin/package-settings`
  contract verbatim, including the original's tolerant error decoder (reads response as text first,
  parses JSON only if present, joins per-field `errors[].{location,message}` when the backend
  returns field-level validation detail). New: `lib/pythonPackagesApi.ts`,
  `hooks/usePythonPackages.ts` (registry list + search/show-disabled filter + settings),
  `hooks/usePackageFiles.ts` (per-package uploaded-wheel-file list, scoped to whichever package the
  files dialog has open — PyPI fetch and manual upload both land in the same list).
  `components/admin/packages/{PackageCard,PackageDialog,PackageFilesDialog,PackageSettingsDialog}`.
  Kept the two destructive confirmations the original had (remove package / remove uploaded wheel)
  via `useConfirmDialog` — worth flagging explicitly since silently dropping a confirm during a
  redesign is exactly the kind of regression that's easy to miss reading the new code in isolation.
  Caught and fixed a 5th `react-hooks/set-state-in-effect` violation in `usePackageFiles`'s
  "no package selected -> clear the file list" branch, same microtask-deferred pattern as always.
  Verified: `tsc`, clean `npm run build` (route present, static), `eslint .` exit 0 — browser check
  still skipped (MCP browser server down this session; CORS/origin-allowlist login blocker also
  still unresolved on the backend side per the user's own plan to fix it separately).
  **Manage Member shipped 2026-09-15** (`navItems` `manage-member.built = true`): ported
  `frontend`'s `/users*` contract — new `lib/usersApi.ts` (list/create/update/deactivate/
  reset-password; `employee_id` and password are immutable after creation, only name/role update)
  and `hooks/useMembers.ts` (active-only list, client-side name/employee-id search, counts).
  Redesigned as a `stats` row + table with three dialogs: `MemberDialog` (add/edit),
  `ResetPasswordDialog`, and `DeactivateMemberDialog` (deliberately higher-friction
  type-the-name-to-confirm, not the generic `useConfirmDialog` yes/no — deactivating a colleague
  mid-shift is exactly the kind of action that shouldn't be a single misclick). Dropped the
  original's `isCurrentUserAdmin`-disables-buttons check as dead logic once redesigned: `AdminGuard`
  already gates the whole page to admins, so if you can see the row you can act on it — no separate
  "admin viewing but not admin enough" tier exists in the flat `is_system_admin` model. Third page
  on `AdminGuard`. Caught and fixed 3 `react-hooks/set-state-in-effect` violations (all three
  dialogs reset their form state in a `useEffect` on open) with the same microtask-deferred
  `Promise.resolve().then(...)` pattern used throughout this app. Verified: `tsc`, clean
  `npm run build` (route present, static), `eslint .` exit 0 — browser check still skipped (MCP
  browser server down this session; CORS/origin-allowlist login blocker also still unresolved on
  the backend side per the user's own plan to fix it separately).
  **Worker Monitor shipped 2026-09-15** (`navItems` `admin/workers.built = true`): ported verbatim
  — `hooks/useWorkerMonitor.ts` polls `GET /v1/workers` every 10s with a cache-busting query param,
  a 1s local clock tick keeps "Xs/m/h ago" text live between polls, and the "anchor to freshest
  heartbeat when the local clock drifts >5min from it" fix (factory PCs aren't always NTP-synced)
  carried over unchanged. Redesigned as a `stats` row (registered/connected/busy/offline) + a plain
  daisyUI `table` (no shared data-table component yet — this page's 4 columns didn't need one).
  Second page to use `AdminGuard`. New: `hooks/useWorkerMonitor.ts` only — no new API module needed,
  it calls `aiFetch` directly like the original (no domain-specific unwrapping beyond `body.data`).
  Verified: `tsc`, clean `npm run build` (route present, static), `eslint .` exit 0 — browser check
  still skipped (MCP browser server down this session; CORS/origin-allowlist login blocker also
  still unresolved on the backend side per the user's own plan to fix it separately).
  **Edge Registry shipped 2026-09-15** (`navItems` `admin/edge-registry.built = true`, first
  admin-only page in `frontend-v2`): ported `frontend`'s `/admin/edges*` contract verbatim —
  `lib/edgeRegistryApi.ts` (list/register/assign/unassign/setAccess/rotateToken/delete),
  `hooks/useEdgeRegistry.ts` (edges + cross-project list for the assignment select, per-edge
  `busyKey` so one card's mutation doesn't disable the rest). New `components/auth/AdminGuard.tsx`
  — a second gate layered on `RouteGuard`, redirecting a non-admin who navigates here directly to
  `/projects` (backend still authorizes `/admin/*` regardless; this is UX only, matching
  `frontend`'s `ProtectedRoute requireSystemAdmin`) — reusable for the remaining 5 admin pages.
  Redesigned as a card grid (`EdgeCard`) with a native-`<dialog>` register form
  (`RegisterEdgeDialog`) and one-time-token dialog (`TokenDialog`), reusing `useConfirmDialog` for
  rotate/delete confirmation. Corrected two daisyUI-5 mistakes caught before commit: `input-bordered`/
  `select-bordered` don't exist in daisyUI 5 (bare `input`/`select` already carries the border), and
  `floating-label` renders input-then-span, not span-then-input — fixed per the daisyui skill's
  `components/{input,select,label}.md` rather than guessing from v4-era memory. Verified: `tsc`,
  clean `npm run build` (route present, static), `eslint .` exit 0 — browser check still skipped
  (MCP browser server down this session; CORS/origin-allowlist login blocker also still
  unresolved on the backend side per the user's own plan to fix it separately).
  **About + System Architecture shipped 2026-09-15** (`navItems` `about`/`docs` `built = true`):
  both are static, redesigned in daisyUI (not ported 1:1) since neither needs the AI backend.
  `/about` is a hero + tech-stack grid + contact/location card, reusing the existing
  `public/sumitomo.png` asset (copied over from `frontend`, wasn't present in `frontend-v2`).
  `/docs` replaces the MUI original's fetch to `/api/system-docs` — confirmed that route doesn't
  exist anywhere in the `frontend` repo (grepped the whole tree, no `app/api` directory at all), so
  the old System Architecture page has been non-functional in production; rather than port a
  fetch to a dead endpoint, `/docs` is a static summary of the four systems / product invariants /
  cross-service contracts sourced from this workspace's own `CLAUDE.md`. New: nothing beyond the
  two page files — no new hooks/API modules, no backend calls. Verified: `tsc --noEmit` clean,
  `rm -rf .next && npm run build` clean (both routes prerender as static `○`), `eslint .` exit 0
  with zero warnings — browser check still skipped (MCP browser server down this session, and the
  CORS/origin-allowlist login blocker is still unresolved on the backend side per the user's own
  plan to fix it separately).
- ~~A component/pattern library on daisyUI primitives (data tables, dialogs)~~ **shipped
  2026-09-15**, on explicit direction ("ทำ 1,2 ให้เสร็จก่อน"): `components/ui/DataTable.tsx`
  (columns/rows + optional client-side pagination — the join-based pager pattern the Release alarm
  log had already built, generalized) and `components/ui/Dialog.tsx` (the native `<dialog>`
  `modal`/`modal-box`/`modal-backdrop` shell, `title`/`description` as `ReactNode` so an icon+text
  header still works). Retrofitted into real usage rather than left as an unused primitive: Worker
  Monitor's and Manage Member's tables, Release's `AlarmDetailTable`, and all 8 admin dialogs
  across Manage Member (`MemberDialog`/`ResetPasswordDialog`/`DeactivateMemberDialog`), Edge
  Registry (`RegisterEdgeDialog`/`TokenDialog`), and Python Package Registry
  (`PackageDialog`/`PackageSettingsDialog`/`PackageFilesDialog`) — each dropped its own
  `dialogRef`/`showModal`/`.close()` boilerplate in favor of the shared `open` prop. The Workflow
  React Flow canvas equivalent and Monaco integration are deliberately **not** folded into this
  library — a canvas editor's node/edge chrome and a code editor don't generalize the way a table
  or a form dialog does; they stay page-specific (see the Workflow packages-panel/Monaco/deploy-
  status entry below). Verified: `tsc`, clean `npm run build`, `eslint .` exit 0 across every
  touched file.
- A cutover plan: route-by-route or big-bang, dual-deploy period, DNS/gateway switch, and a decision
  on whether `frontend/` is deleted or archived post-cutover.

**Self-QC pass (2026-09-15)**, on request ("ลอง QC frontend-v2 ที่ทำขึ้นมาหน่อย ว่ามีบั๊ก และตรงตาม v1
หรือยัง") — code-read review (no live backend, so runtime/browser behavior is unverified) across the
session's newer surfaces. Found and fixed 4 real defects, all still `tsc`/`build`/`eslint` clean:
- **Login form could leak the password into the URL.** `LoginForm`'s `<form>` had no `method`
  attribute (defaults to GET). The real submit path is `onSubmit`'s `preventDefault()` + `fetch()`,
  which never triggers a browser navigation — but if that handler hasn't attached yet (a hydration
  race: the user hits Enter or clicks Submit before React finishes hydrating), the browser falls
  back to a native form submission, serializing `employeeId`/`password` into the current URL's
  query string — into browser history, server access logs, and any `Referer` header. Reported
  live by the user hitting exactly this on the freshly-started dev server. Fixed with
  `method="post"` as defense-in-depth; the real fix is that `onSubmit` should always win, this
  just makes the fallback safe too.
- **Deploy Status showed/sorted by the wrong timestamp.** `lib/deploymentsApi.ts`'s
  `WorkflowDeployment` interface was missing `updated_at` (confirmed present on the backend
  struct, `ai-service/internal/domain/workflow.go`) even though `frontend`'s equivalent sorts and
  displays deployments by `updated_at`, not `created_at`. `useDeploymentStatusTab.ts` had silently
  fallen back to `created_at` for both the sort order and "pick the most recently active
  deployment" logic — meaning a deployment's position in the list and its auto-selection as
  "newest active" never reacted to its own status progressing, only to when it was first created.
  Added the missing field and switched both call sites (plus the sidebar's relative-time label) to
  `updated_at`, matching `frontend`'s `DeployStatusTab.tsx` exactly.
- **New zone/pipeline colors on the Monitoring diagram broke their own color picker.** `addZone`
  and `onConnect` in `useMonitoringDiagram.ts` defaulted to `"var(--color-info)"` — correct for the
  CSS the node/edge renderers consume, but a zone/edge color is user-authored diagram content (like
  an annotation label's color), not UI chrome, and it round-trips through a plain
  `<input type="color">` in `PropertiesPanel`, which cannot parse a CSS custom property and
  silently normalizes to black. Changed both defaults to literal hex (`#0891b2` zone, `#60a5fa`
  pipeline), matching `frontend`'s original literal defaults exactly — the CSS-var convention
  applies to chrome, not to persisted user data.
- **`DataTable`'s pager could land on an empty page.** Client-side pagination stored `page` as raw
  state with no clamp — if the row count shrank while sitting on a later page (a search filter
  narrowing results under a paginated table), the table would show a blank page until the user
  manually paged back. Made the displayed page a derived, clamped value instead of trusting the
  stored one; no page in this app has hit this yet (no current table combines search + `pageSize`),
  but it's a shared primitive other pages will build on, so it's worth being correct now rather
  than "found later by whichever page ships it first."
**`crypto.randomUUID()` broke every local-id generator over plain HTTP (2026-09-15, live-reported):**
found while the user was actually testing against the dev server over the LAN IP (`http://192.168.89.222:3001`) once CORS was unblocked — `newWorkflowDefinition()` threw `TypeError` on the
Workflow page. `crypto.randomUUID()` is spec-restricted to secure contexts (`https:`, or
`http://localhost`/`127.0.0.1`); a plain-HTTP LAN IP is not secure, so the browser exposes no
`randomUUID` there at all and calling it throws instead of returning `undefined`. This was landmine
already planted in 6 files this session (`useFactoryMapPoints`, `useMonitoringDiagram`,
`useWorkflowEditor`, `ZoneEditor`, `workflowEditor/definition.ts`, `DashboardView`) that would have
hit the same way as soon as anyone opened those features from a non-localhost, non-HTTPS origin —
exactly the shape production is running in behind `ai.dxfa.srt` (HTTPS, fine) but also exactly the
shape every dev-server LAN test hits. New `lib/uuid.ts`: `randomId()` — tries `crypto.randomUUID()`
first, falls back to hand-building a UUID v4 from `crypto.getRandomValues()` (not
secure-context-restricted) when unavailable. All 6 call sites switched over. Also unrelated but
worth recording since it surfaced in the same live session: an `InvalidAccessError` on
`RTCPeerConnection.setRemoteDescription` ("the order of m-lines in subsequent offer doesn't match
previous offer/answer") from `hooks/useCameraLivePreview.ts:212` while opening a Camera node's zone
editor — not yet investigated, flagged for a future pass.

No other correctness gaps found in this pass — the mock-data pages (Release), the intentionally
in-memory ones (Factory Mapping points, dataset background-image flags), and the still-open items
above (cutover plan, live browser verification) are pre-existing, disclosed limitations, not new
findings. Parity assessment against `frontend`: every ported contract this session (Edge Registry,
Manage Member, Worker Monitor, Python Package Registry, Monitoring, Workflow packages/validate/
deploy-status) was cross-checked endpoint-by-endpoint against the corresponding `frontend` source
and matches, with two documented deliberate exceptions (About/Docs redesigned rather than 1:1
ported — see their own entries above) and the one *improvement* found along the way: the
Packages tab is real and reachable in v2, whereas the equivalent dialog in production `frontend`
has no button anywhere that opens it.

**Pre-cutover QC pass (2026-09-17)**, on request ("QC อีกรอบ ทั้ง frontend v1,v2 แล้วแก้ v2 ให้ไม่มีบั๊ค
พร้อมขึ้น prod") — 5 parallel QC sweeps (auth/routing, Live Monitor/WebRTC, workflow editor/deploy,
admin pages/shared layout, project pages) each read-compared `frontend-v2` against `frontend`'s real
behavior and fixed genuine defects in place. Found and fixed:
- Logout wasn't revoking the refresh token server-side.
- The live-reported `InvalidAccessError` (m-lines mismatch) in `useCameraLivePreview.ts`: no
  `signalingState` guard before applying a renegotiation offer, and the failure was uncaught —
  video just froze silently. Fixed: guard + try/catch → clean `error`/`reconnecting` state; added a
  visible "reconnecting…" message (there was none). `frontend`'s identical bug left untouched
  (production, separate system).
- Event tool config offered `aggregate_only`, a value `ai-service` explicitly rejects — removed.
- Publishing a version in Deploy didn't sync the workflow's bumped `updated_at` back into the
  editor, causing a false optimistic-lock conflict on the next Save Draft — fixed.
- Freshly-trained models showed "No metrics reported" — v1 backfills metrics from the training job
  when the model row's own are empty; v2 didn't. Fixed.
- Event evidence (snapshot/clip) never refreshed after expanding a row — v1 polls every 3s until it
  appears (async generation); v2 fetched once. Fixed.
- Dead daisyUI v4 `-bordered` classes (`input-bordered`/`select-bordered`/`textarea-bordered`) swept
  from every remaining file (11 files: `LoginForm`, `EdgePropertiesDialog`, `LiveMonitorView`,
  `CreateWorkflowDialog`, and the workflow editor tool configs) — daisyUI 5 borders by default.
- **Incident, self-contained:** one QC agent ran an unscoped multi-file regex "fix" that corrupted
  ~25 files (stray spaces mangling string literals/imports/JSX). Caught immediately via a `tsc`
  regression, the agent was killed, every file was manually repaired, and the retry ran under a
  hard single-file-`Edit`-only rule. No lasting damage — verified `tsc`/`eslint`/`npm run build`
  clean before and after.
Final state: `tsc --noEmit`, `npx eslint .`, and `rm -rf .next && npm run build` all pass with zero
errors/warnings across the whole app.

**Cutover executed (2026-09-17)**, on direct request ("เปลี่ยนจาก v1 เป็น v2 เลยยย"), confirmed via
`AskUserQuestion`: switch now without a live browser smoke-test first, keep `frontend` (v1) running
as a fallback rather than retiring it. Sequence:
1. Added `frontend-v2/Dockerfile` + `.dockerignore` (no Dockerfile existed yet) — mirrors
   `frontend`'s multi-stage `node:22-alpine` build, minus the `server.ts`/`workerLogRelay.ts` v1
   carries for its custom server; same `NEXT_PUBLIC_AI_API_BASE_URL` build arg/env contract.
2. `192.168.100.6` (the frontend VM) has no outbound internet — confirmed live, so the image was
   built **locally** (`docker build`, tag `ai-frontend-v2:1.0.0`, arg
   `NEXT_PUBLIC_AI_API_BASE_URL=https://ai.dxfa.srt/api/ai`) and shipped over with
   `docker save | ssh jmadmin@192.168.100.6 docker load` — the same registry-push-is-broken
   workaround documented for `frontend` deploys (`registry.dxfa.srt` push still 503s; not
   re-investigated here, out of scope).
3. New compose service `~/ai-frontend-v2-cd/docker-compose.yml` on `192.168.100.6`, container
   `ai-frontend-v2`, host port **3002** (container 3000) — deliberately a new port, not a
   replacement of `ai-frontend`'s 3001, so v1 keeps running untouched as instant fallback.
   Healthcheck hits `/` (v1's hit `/index/ai-initiative`, a route that no longer exists in v2's
   `/projects`-rooted structure).
4. Verified `ai-frontend-v2` healthy and serving real HTML (`data-theme="tianyan"`, the redesigned
   theme) directly on `:3002` before touching the gateway.
5. On the gateway VM (`192.168.100.9`), backed up
   `~/gateway/nginx/nginx.conf.bak-pre-v2-cutover-<date>`, then changed the `upstream frontend`
   block from `192.168.100.6:3001` to `:3002`. **Gotcha hit and fixed:** the first edit used
   `sed -i`, whose default rename-based in-place edit changes the file's inode — since
   `~/gateway/docker-compose.yml` bind-mounts that single file into the long-running
   `gateway-nginx-1` container, the running container kept serving the *old* inode's content
   (`nginx -s reload` re-reads config but the mount itself was already stale). Fixed by following
   the documented reload procedure (`docker compose -f ~/gateway/docker-compose.yml restart nginx`,
   a full container restart, not `exec nginx -s reload`) — that re-resolves the bind mount against
   the current file.
6. Verified through the real public gateway: `https://ai.dxfa.srt/` and `/projects` return 200 and
   serve `frontend-v2`'s HTML (`data-theme="tianyan"`); `/api/ai/v1/auth/login` still returns 405 on
   GET (confirms the `ai_service` upstream path is untouched — only the `frontend` upstream moved).
   `ai-frontend` (v1, port 3001) confirmed still `Up`/`healthy` afterward — untouched, one-line
   rollback (`sed` the upstream back to `:3001` — writing with `tee`/full-file-rewrite this time,
   not `sed -i`, then the same `restart nginx`).

**Risks / left open:**
- No live/authenticated browser click-through was done before flipping the gateway (explicit user
  choice — see `AskUserQuestion` answer above); real users are now the first live exercise of every
  flow this session's QC could only verify by reading code and running `tsc`/`build`/`eslint`.
- `frontend` (v1) is still deployed and running as the fallback target, not deleted — a deliberate,
  reversible state, not a leftover. No decision yet on when to retire it.
- The image shipped to production via the manual `docker save | ssh docker load` workaround, not a
  registry push (`registry.dxfa.srt` 503s independent of this work) — no CI/CD path for
  `frontend-v2` yet; every future change repeats this by hand until that's fixed.
- `mcp-server/` (Phase 15) has never been exercised against real backend data — no service account
  provisioned yet.

**Exit — met 2026-09-17:** `frontend-v2` reached route parity with `frontend`, is authenticated
against the real backend, passed the same verification bar (`tsc --noEmit`, `next build`, a 5-agent
QC pass exercising every user flow by code-read), and the cutover decision was made and executed —
`https://ai.dxfa.srt/` now serves `frontend-v2` in production, `frontend` (v1) retained as fallback.

---

### Phase 15 — AI Platform MCP Server (`mcp-server/`) — 🟡

**Goal:** let Claude (or any other MCP-compatible client) call the real `ai-service` API directly —
list/inspect projects, datasets, model versions, and Workflow Events, and start a detection
training job — instead of a human curling the API by hand. Requested 2026-09-15
("อยากให้สร้าง MCP server ที่ expose API ของ ai-service ให้ Claude/LLM อื่นเรียกใช้ได้").

**Stack:** Python, FastMCP 3.x (`fastmcp` on PyPI — both it and `httpx` were already installed on
the dev machine, confirming the user's own instinct that FastMCP is the fastest path here).

**Design decisions:**
- **No new authorization surface.** The server logs in as a real user account
  (`POST /v1/auth/login`, same endpoint every frontend uses) via `MCP_AI_EMPLOYEE_ID`/
  `MCP_AI_PASSWORD`, then rides the standard access/refresh token rotation — `mcp_server/auth.py`
  mirrors `frontend-v2/lib/aiAuth.ts`'s login+refresh contract exactly (same endpoints, same token
  shapes), minus the multi-tab concurrent-refresh dedupe, which doesn't apply to a single server
  process. Whatever that account can do on the backend is exactly what these tools can do — the
  README is explicit that this should be a dedicated service account provisioned through Manage
  Member with only the access this integration needs, not a real person's login, since
  `trigger_training` launches real GPU work billed/attributed to whoever's account it is.
- **Every tool is a thin pass-through** to a real endpoint the frontends already use
  (`mcp_server/client.py`'s `request()` mirrors `aiFetch`'s envelope-unwrap and single-retry-on-401
  behavior) — no logic duplicated or reinvented beyond the request shape.
- **Transport is configurable**, defaulting to `stdio` (a client spawns the process locally, e.g.
  Claude Code/Desktop) with `streamable-http`/`sse` available via `MCP_TRANSPORT` for a standalone
  server other clients/machines can share.
- **Tools are organized by domain** under `mcp_server/tools/*.py`, mirroring
  `frontend-v2/lib/*Api.ts`'s own module boundaries exactly (one tools file per API module) — the
  shared `FastMCP` instance lives in its own `app.py` specifically so `tools/*.py` can import it
  without a circular import back through `server.py` (which imports the `tools` package for its
  registration side effects).

**Expanded same day to cover the whole system (2026-09-15, "MCP ยังไม่ครบทั้งระบบนิ" — not complete
for the whole system yet): 65 tools across 13 domains**, every one still a thin pass-through with no
new backend surface:
- **Projects** — `list_projects`, `get_project`, `create_project`, `delete_project`
- **Datasets** — `list_datasets`, `create_dataset`, `delete_dataset`
- **Labels** — `list_labels`, `create_label`, `update_label`, `delete_label`
- **Images/annotations** — `list_images`, `delete_image`, `get_image_annotations`,
  `save_image_annotations` (full replace, not append)
- **Model versions** — `list_model_versions` (read only)
- **Jobs** — `list_jobs`, `get_job`, `trigger_training`, `trigger_autolabel` (its docstring warns
  the model about the known duplicate-annotation defect, BUG-08, before re-running it)
- **Workflows** — `list_workflow_tools`, `list_workflows`, `create_workflow`, `get_workflow`,
  `save_workflow_draft`, `publish_workflow_version`, `list_workflow_versions`,
  `generate_workflow_code`
- **Deployments** — `list_deployments`, `create_deployment`, `stop_deployment`
- **Edges** — project view (`list_project_edges`, `get_project_edge`) + admin registry
  (`list_registry_edges`, `register_edge`, `assign_edge`, `unassign_edge`, `set_edge_access`,
  `rotate_edge_token`, `delete_registry_edge`)
- **Workflow Events** — `query_events`, `list_event_catalog`, `list_event_evidence`
- **Dashboards** — `list_dashboards`, `query_event_analytics`
- **Project members** — `list_project_members`, `add_project_member`,
  `update_project_member_role`, `remove_project_member`
- **Platform users (Manage Member)** — `list_users`, `create_user`, `update_user`,
  `deactivate_user`, `reset_user_password`
- **Python Package Registry (admin)** — `list_python_packages`, `get_package_settings`,
  `update_package_settings`, `create_python_package`, `update_python_package`,
  `delete_python_package`, `list_package_files`, `fetch_package_from_pypi`, `delete_package_file`
- **System** — `list_workers`, `get_device_info`

Deliberately still not exposed: anything needing a binary payload the MCP tool-call shape can't
carry naturally — uploading a dataset image, importing a model `.pt` file, or uploading a package
wheel file (`fetch_package_from_pypi` covers the common case of a publicly-available package
instead). README.md's tool table is grouped by the same `tools/*.py` module and is the contract
that it must always list every tool that exists — scope grows one deliberate addition at a time.

**Verified:** package installs cleanly (`pip install -e .`), `mcp.list_tools()` returns all 65
tools with descriptions (no import errors across any of the 13 tool modules), `py_compile` clean,
and calling a tool with no credentials configured returns a clean `{"error": "..."}` result (the
intended failure mode) rather than an unhandled traceback. **Not yet verified:** a real service
account has not been provisioned yet, so no tool has actually been exercised against live
`ai-service` data end-to-end.

**Left:**
- Provision the actual service account (Manage Member) and confirm end-to-end against live data.
- Register the server in a real client's MCP config (Claude Code `.mcp.json` / Claude Desktop) and
  confirm a real tool-call round-trip.
- Decide whether this ships as `stdio` (per-developer, spawned locally) or as a standalone
  `streamable-http` deployment other people/tools can share — currently just supports both, no
  decision made on which is the primary intended usage.

**Known limitation, deliberately deferred (2026-09-17):** `ai-service` has no API-key/personal-
access-token concept at all — only JWT (user login) and `SERVICE_TOKEN` (worker-only; confirmed by
grep, the only other "API key" hit in the codebase is `LOGIC_GENERATOR_API_KEY`, an unrelated
external-LLM key for the quick-setup code-gen feature). That means `MCP_AI_PASSWORD` is a real
account's plaintext password sitting in an env file — asked the user whether to build a proper
API-key system first (new `ai-service` table + auth-middleware path + issue/revoke endpoints + a
frontend page to generate one, real backend work, not a small addition) versus a `SERVICE_TOKEN`-
style broader-scope token versus just proceeding as-is. **Decision: proceed with employee_id/
password for now** — revisit if this integration grows beyond the current single-developer,
locally-spawned usage.

**Exit:** a provisioned service account, at least one tool call verified against live data through
a real MCP client, and a decision on stdio-vs-hosted made and reflected in this section.

---

## 7. Immediate Execution Order

Foundation complete: `EventEnvelope v1` + authoring + validation + immutable contract; ingestion with
idempotency + `none`/`full_payload`; Edge emission + durable spool + retry/backoff + ack + local
health; project Event history API + typed client; Edge **Workflow process supervisor** —
desired-deployment long-poll (cursor-based), `configure_workflow()` binding, runtime prepare, process
launch/stop/crash-restart, status reporting (2026-07-29, see §10 Change Log).

Next work, in order:

1. ~~Tighten crash-backoff-restart timing~~ — delivered 2026-07-29 (2s local ticker).
2. ~~Auto-bind `tools.event.emit` from the now-running supervisor~~ — delivered 2026-07-29 (live-proven).
3. ~~Event **schema catalog** + project field-discovery API~~ — delivered 2026-07-29.
4. ~~**Event History** screen~~ — delivered 2026-07-29, see §10 Change Log.
5. ~~**Retention cleanup**~~ — delivered 2026-07-29, see §10 Change Log.
6. ~~Rollback (revert to a previous version on repeated upgrade failure) + resource limits for the
   process supervisor~~ — delivered 2026-07-30, see §10 Change Log.
7. Finalize `aggregate_only`, rollup definitions, aggregate storage.
8. Safe analytics filter/group/aggregate/time-bucket APIs.
9. Saved query definitions.
10. First dashboard widgets: KPI, table, time series.
11. Workflow clean-code extraction + typed Tool capability/permission declarations.
12. Variables/Logs/Timer runtime behavior via the supervisor.
12. Interactive sessions + execution streaming.
13. HTTP + MQTT Tools, then Storage/Database/Model Tools.
14. Deployment observability, security hardening, production release gates.

### 7.1 Edge-camera Live Preview — implementation handoff

**Status:** AI Service + Edge Agent + Frontend all delivered (2026-07-29, see Change Log). Not
deployed anywhere and not exercised against real Jetson hardware/camera/browser end-to-end — see the
Change Log entries' "Known limitations" for exactly what is and isn't verified. Snapshot/dataset
capture (unaffected by this feature) continues to work via the separate capture-requests flow.

**User outcome:** In Dataset → Add Media → RTSP/Edge Camera, the user selects a registered camera,
starts a live view, waits for the desired moment, then presses **Capture to Dataset**. Live preview
and capture are deliberately separate: preview may be reduced to about 5 FPS/720p, while capture
continues using the existing full-resolution one-shot RTSP path.

**Selected transport for the first production increment:** HTTPS backend-relayed JPEG preview,
not direct browser→Edge/RTSP and not WebRTC yet. The Edge is outbound-only and the browser page is
HTTPS, so this works even when the browser cannot route to the Jetson subnet and avoids mixed
content, exposing an Edge token, or requiring a TURN server. Edge opens one persistent FFmpeg
process per active preview session; AI Service retains only the latest frame in memory; browser
long-polls for the next sequence. No preview frame is written to PostgreSQL, MinIO, logs, or disk.
Keep the hub behind an interface so WebRTC/TURN can replace the media transport later without
changing the browser authorization or session lifecycle.

**Browser-facing contract (JWT + project authorization):**

- `POST /v1/projects/{project_key}/cameras/{camera_id}/live-sessions`
  - action: `ProjectActionRead`; verify active camera belongs to an Edge in the project and is enabled.
  - response `201 {"data":{"id":"uuid","status":"pending","expires_at":"..."}}`.
- `GET /v1/projects/{project_key}/live-sessions/{id}`
  - returns `pending | active | failed | stopped | expired`, plus safe `error_code/error_message`.
- `GET /v1/projects/{project_key}/live-sessions/{id}/frame?after={sequence}`
  - long-poll up to ~15 seconds; `200 image/jpeg` with `X-Frame-Sequence` and `Cache-Control: no-store`;
    `204` when no newer frame; validate that the caller may read the owning project.
  - cap frame size (suggested 2 MiB) and never return an RTSP URL or Edge identity secret.
- `DELETE /v1/projects/{project_key}/live-sessions/{id}`
  - idempotently marks stopped and wakes the Edge; frontend calls it on Stop, camera change, dialog
    close, component unmount, and page navigation.

**Edge-facing contract (per-device bearer token):**

- `GET /v1/edge/live-sessions` — ~18-second long-poll; `204` if no work, otherwise
  `{"data":{"id","camera_key","max_width":1280,"fps":5,"jpeg_quality":5}}`.
- `POST /v1/edge/live-sessions/{id}/state` with
  `{"status":"active|failed|stopped","error_code?","error_message?"}`; verify session belongs to
  the authenticated Edge.
- `POST /v1/edge/live-sessions/{id}/frames` with `Content-Type: image/jpeg` and
  `X-Frame-Sequence`; maximum body 2 MiB; accept only for that Edge/session and replace the previous
  in-memory frame atomically.
- `GET /v1/edge/live-sessions/{id}` (or a cancellation flag returned from frame POST) lets the Edge
  stop FFmpeg quickly after browser disconnect. A periodic check no slower than 2 seconds is
  acceptable for v1.

**AI Service work:**

1. Add `internal/domain/live_preview.go` with session/status/error DTO-neutral domain types.
2. Add `internal/hub/live_preview_hub.go`: concurrency-safe session map, latest-frame buffer,
   per-Edge work notification, per-session frame notification, TTL cleanup, and hard limits.
   Correctness must not depend solely on an in-process notification; long-polls also use a ticker.
3. Add a live-preview usecase that owns validation, state transitions, expiry (suggested 2 minutes
   idle / hard maximum 15 minutes), one active session per camera or a documented small per-Edge
   limit, and ownership checks.
4. Add `internal/handler/http/live_preview_handler.go`; Huma for browser routes, raw Chi for binary
   Edge routes. Apply JWT/project auth to every browser route and Edge token/resource ownership to
   every Edge route. Use `http.MaxBytesReader`, strict JSON decoding, `Content-Type` validation,
   no-store headers, and generic errors that never include RTSP URLs.
5. Wire hub/usecase/handler in `cmd/api/main.go`. This first increment is intentionally ephemeral:
   a backend restart ends sessions; frontend reconnects. If multiple AI Service replicas are
   introduced, replace the in-memory hub with Redis/NATS or enable sticky ownership before rollout.
6. Add handler/usecase race-aware tests: unauthorized, wrong project, wrong Edge, disabled camera,
   stale/expired session, oversized/non-JPEG frame, sequence ordering, stop/cleanup, and concurrent
   producer/consumer. Run `go test -race` for the hub package.

**Edge Agent work:**

1. Add typed live-session DTO/client methods in `client.go`; use the existing Edge token and the
   long-poll HTTP client. Never log complete server responses if they might later contain secrets.
2. Add `live_preview.go` with `RunLivePreviewPoll(ctx, client)` and a bounded session supervisor.
   Only serve camera keys present/enabled in the local config.
3. Start one persistent FFmpeg process for a session, for example RTSP-over-TCP with connection
   timeout, scaling capped at 1280px while preserving aspect ratio, `fps=5`, and
   `image2pipe`/MJPEG to stdout. Parse JPEG SOI/EOI safely with a bounded buffer; upload each complete
   frame and discard intermediate frames when network upload is slower than production so latency
   stays low rather than building a queue.
4. Tie FFmpeg to a cancellable context; kill and `Wait()` on Stop, expiry, config camera removal,
   agent shutdown, or upload/auth failure threshold. Bound concurrent sessions (suggested 1 on
   Jetson initially), use exponential retry for transient backend errors, and report a safe failure
   code (`camera_unreachable`, `ffmpeg_failed`, `session_expired`) without FFmpeg stderr/RTSP URL.
5. Start the poll loop from `main.go`. Expose only aggregate live-preview status in the local status
   API; never expose URL/credentials. Add tests around JPEG framing, cancellation, latest-frame
   dropping, concurrency limit, and redacted errors.

**Frontend work:**

1. Move capture/live endpoint types and envelope parsing out of `EdgeCameraCapture.tsx` into a typed
   API module (e.g. `lib/cameraCaptureApi.ts`), using `aiFetch`.
2. Refactor `EdgeCameraCapture` to own a `<img>` preview fed by successive authenticated frame
   fetches converted to revocable object URLs. States: connecting, live, reconnecting, stopped,
   offline/error. Revoke every old URL and abort outstanding fetches on cleanup.
3. Buttons: **Start Live**, **Stop**, and **Capture to Dataset**. Capture remains the existing
   `dataset_capture` request and must work while live preview continues. Show the returned captured
   image/dataset refresh independently from the low-resolution preview.
4. Never place JWT in a query string or `<img src>`; fetch frames through `aiFetch` so the
   Authorization header remains supported. Disable Start for offline/disabled cameras and reset the
   session when camera selection changes.
5. Remove/keep unreachable the legacy browser direct-RTSP proxy UI; browser must never receive a
   stored RTSP URL or camera credentials.

**Deployment order and compatibility:**

1. Deploy AI Service routes/hub first; confirm unauthenticated browser route returns 401 and invalid
   Edge token returns 401 (not 404/405).
2. Build/deploy ARM64 Edge Agent; confirm heartbeat remains healthy and the new poll gets 204 while
   idle. FFmpeg must exist on the Jetson (already installed in the current device).
3. Deploy frontend last. Older Edge Agents simply never claim live sessions; backend expires them
   and UI shows an actionable “Edge Agent does not support Live Preview” timeout.
4. Suggested environment knobs:
   `LIVE_PREVIEW_FPS=5`, `LIVE_PREVIEW_MAX_WIDTH=1280`,
   `LIVE_PREVIEW_MAX_FRAME_BYTES=2097152`, `LIVE_PREVIEW_IDLE_SECONDS=120`,
   `LIVE_PREVIEW_MAX_SESSION_SECONDS=900`, `LIVE_PREVIEW_LONGPOLL_SECONDS=18`.

**Acceptance checks:**

- Start Live reaches visible motion within 3 seconds on the current LAN and stays near real time
  (no ever-growing delay) for 15 minutes.
- Clicking Capture while Live is running adds one full-resolution image to the selected dataset;
  preview continues afterward.
- Stop/dialog close terminates Edge FFmpeg within 3 seconds; no orphan process remains.
- Camera offline, Edge offline, backend restart, token rejection, and temporary network loss all
  produce bounded cleanup and actionable UI errors.
- Two unauthorized cases (wrong project JWT and wrong Edge token) cannot read/inject frames.
- Browser network responses, backend/Edge logs, status APIs, and plan contain no RTSP credentials,
  JWTs, Edge tokens, or JPEG payloads.
- AI Service `go build ./...`, `go vet ./...`, `go test ./...` (+ hub race test); Edge `go build`,
  `go vet`, `go test`; frontend `npx tsc --noEmit` and production build pass.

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

### 2026-11-30 (remove Peeko/admin and FA hostname; Phase 11) - Deployed

- After a read-only usage audit, the operator explicitly retired `peeko.ai`, `admin-digitaltransformation-fa.srt` and `digitaltransformation-fa.srt`. Removed their host blocks, HTTP redirects and proxy targets .13:8089/.13:8090/.6:3003. Active inventory is 8 names/IP entries and 39 application routes.
- Preserved `backend.digitaltransformation-fa.srt`: running inspection-service AD_LOGIN_URL and FA AUTH_API_URL/BACKEND_URL reference it. No upstream uninstall or DNS/certificate deletion.
- Canary proxy/streaming 39/39, production certificate/status 41/41, retirement 34/34, smoke 10/10 and real backend clients 4/4 pass. Graceful reload; zero container restarts. Backup: `/home/jmadmin/gateway/backups/caddy-pre-peeko-fa-removal-20261130`. See `deploy/caddy/README.md` and `retired.json`.


### 2026-11-30 (shared gateway: remove retired publications; Phase 11) - Deployed

- Operator kept only `/api/material/`, `/curing`/`/curing/`, and the AI-domain `/api/curing/` from the retirement-candidate table, and requested removal of the other candidates plus `ai.dxfa.srt`, `dx.ai-vision.srt`, `srt-platform.ai`.
- Removed Bifrost/key portal/old LLM/IAM/test-FA host blocks; holiday/docs and legacy admin-portal proxies. Current frontend admin pages remain. Kept IP-based access, material and curing targets unchanged, plus all other active services. HTTP/HTTPS fallback rejects unknown/retired hosts. No DNS, certificate, or upstream-service uninstall.
- Active inventory: 11 names/IP entries, 43 application routes. Canary route/streaming 43/43; removal/retention checks 25/25; production certificate/status checks 47/47; smoke 10/10; real clients .100.6/.100.15/.89.222 5/5. Caddy was gracefully reloaded with zero container restarts. Backup: `/home/jmadmin/gateway/backups/caddy-pre-retirement-20261130`.
- Updated route inventory, smoke/current production verification and runbook; original migration artifacts remain historical. Full authenticated workflows/large uploads are still outside these checks.


### 2026-11-30 (shared gateway nginx to Caddy; Phase 11) - Deployed

- Migrated the live shared gateway on 192.168.100.9 to digest-pinned Caddy 2.11.9 using the existing CA/leaves, 19 hostnames/IP entries and 66 application routes. The user confirmed IAM API-key exchange/cache and Bifrost response-body rewriting are retired; ordinary IAM/Bifrost proxy routes remain.
- Docker bridge/published ports match nginx; host-network canary tests had failed from external clients. No DNS/firewall/private-key change. Preserved path rewrites, admin exceptions, MinIO Host/encoded URI, body limits, SSE/WebSocket, per-route method and IP restrictions, and header sanitization. Access/error logs omit query strings and Referer; confidential hosts/login keep logging disabled.
- Evidence: canary route/streaming 59/59, deliberate broken AI rewrite 55/59, corrected spoof-IP denial 8/8, TLS/log 6/6, smoke before/after 10/10. Production certificate/status checks 80/80; real clients .100.6/.100.15 and Peeko admin workstation .89.222 pass 5/5. Full comparison has five existing upstream problems and eight invalid loopback/DNAT probes superseded by the passing corrected spoof tests.
- Cutover backed up the original config and Compose at `/home/jmadmin/gateway/backups/caddy-cutover-20261130T051846Z`; nginx and canary are retained stopped. `deploy/caddy/switch.sh` auto-restores nginx on smoke failure; `rollback.sh --execute` restores it manually. No real authenticated sign-in, production signed download or 2-GB upload was performed. IAM/test-FA/holiday upstream availability remains outside this migration.


### 2026-12-08 (Logic generator: empty reply when the model reasons too long; ai-service) — Deployed 2026-12-08 (ai-service 0.1.49, platform 0.1.116, commit d6f851c; image ai-service:0.1.49 on 100.5, health OK, previous .env.bak-0.1.48)

- Reported: Generate logic failed with "model response was not a JSON object" (Thai prompt: person in ROI, NG, POST 1 to API, snapshot). The prod log showed `finish_reason="length" chars=0 completion_tokens=4096` on both attempts: the model spent the whole 4096-token budget reasoning and returned no content (an earlier success used 3259 tokens, so it was near the limit).
- Fixed in `ai-service/internal/usecase/quicksetup/logic.go`: `generationMaxTokens` 4096 -> 8192; an empty reply is now reported as "model returned an empty answer (it ran out of tokens while reasoning)" and the retry tells the model to answer immediately with the JSON. New test `TestEmptyReplyIsNamedAndRepaired`.
- Verification: go build/vet clean, new test and the repair/zone-hint tests pass. Not yet confirmed against the real gateway (it must accept max_tokens 8192; ant-queen was not checked) and the user has not retried the prompt.

### 2026-12-08 (Edge :9090 "Test HTTP connection"; edge-agent) — Built, not committed, deployed or installed on a device (edge-agent 1.9.55, platform 0.1.115)

- Why: with no camera there is no deployment, and the backend refuses a DeepStream Workflow without a Camera node (`missing_camera`), so the HTTP nodes of a Workflow cannot be tested. The operator wants to check that the Edge can reach an API (for example the endpoint that receives the signal) before any camera exists.
- Delivered: card "Test HTTP connection" on the local UI (`server.go`) and `POST /api/http-test` (`http_test_handler.go`), behind the local Basic Auth like every device control (not a public monitor path). Fields: URL (http/https, no user:password in it), method GET/HEAD/POST, optional JSON body (POST, 32 KB), one optional header (name + value, for Authorization / X-API-Key). Result: reachable or not, HTTP status, duration, and a plain cause (`dns`, `refused`, `timeout`, `tls`, `unreachable`, `network`); a 401/403 is reported as reachable with a credentials hint.
- Safety: JSON content type required (no cross-site form post with cached Basic credentials); response body and headers are discarded, never returned; nothing typed is stored or logged; messages are fixed phrases (never `err.Error()`, which carries the URL); redirects are not followed; no proxy (same as the Workflow HTTP tool); forbidden headers (Host, Content-Length, ...) and CR/LF in values are rejected; 10 s timeout. TLS: a certificate failure fails by default; only when `AI_HTTP_TOOL_ALLOW_INSECURE_TLS` is set on the Edge does it retry unverified, exactly like the Workflow HTTP tool, and the result says the certificate was not verified.
- Verification: `go build`, `go vet`, 8 new tests pass (200, 401, header/body/redirect, refused + DNS + no URL echo, timeout, TLS with and without opt-in, input rejection, route behind login). `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk` fails with and without this change (pre-existing). arm64 build `artifacts/edge-agent-linux-arm64-1.9.55` (sha256 `d446c645f4c1171dacb82f7736f362711728e3b75f301066f18fed06c5ee006c`, unsigned, same flags as `deploy/deploy.ps1`). The page was not opened in a browser and the build was not installed on any Edge.
- Limitations: a probe only; it is not the Workflow's own call (a 200 here does not prove the Workflow's payload or auth is right). POST sends to the real endpoint. Loopback and private addresses are allowed on purpose (the operator is logged in to this device).

### 2026-12-08 (Logic generator: logs call and misleading zone hint; ai-service) — Deployed 2026-12-08 (ai-service 0.1.48, platform 0.1.114)

- Reported: Generate logic failed with `dry-run: main(event) raised TypeError: _Logs.info() takes 2 positional arguments but 3 were given (main.py line 40)` followed by "Zone transition events have no models field…". The dry-run was right: the real runtime (`edge-agent/python_tools/tools.py` `LogsTool.info(message, **kwargs)`) rejects a second positional argument too, so the model had written `tools.logs.info(a, b)`. The prompt only said `tools.logs.info(message)`, and the one retry's repair text was generic.
- Fixed in `ai-service/internal/usecase/quicksetup`: the prompt now says the message is one string (f-string) and extra context goes in keyword arguments; `repairInstruction` spells out the rewrite for a logs positional-argument error; the zone-event hint ("no models field") is only appended when the error is about a missing field (`models`, `NoneType`, `KeyError`), so it no longer points at the wrong cause. Two new tests.
- Verification: `go build ./...`, `go vet` on the package, the two new tests pass. `TestDryRunCatchesRuntimeFailures` and `TestGenerateLogicCodeRunsTheDryRun` fail on this machine before and after the change (the local Python in Temp cannot start: `Could not find the standard library directory`), so the dry-run itself was not exercised here. The model's output is not deterministic; whether the retry now succeeds for the user's prompt is not verified.
- Deployed from a clean HEAD worktree (`6f40737`), no migration: image `ai-service:0.1.48` loaded on 100.5, `.env` kept as `.env.bak-0.1.47`, `AI_SERVICE_IMAGE` switched, `/health` 200, gateway `https://tianyan.ai/` 200. Docker Desktop on the dev machine had to be started before the build.

### 2026-12-03 (Rename the visible product name to SRT AI VISION PLATFORM; Phase 14) — Deployed 2026-12-03 (frontend 0.1.61, platform 0.1.113)

- The name users see changed from TIANYAN to **SRT AI VISION PLATFORM** and the "Industrial Vision & Edge AI Platform" tagline was dropped: browser tab title and template (`app/layout.tsx`), Navbar (now truncates on narrow screens), Login subtitle, About page (title, subtitle now only "by piepie", first sentence) and the two "active account" hints (`AddMemberDialog`, `projectMembersApi` comment).
- Not changed on purpose: the `tianyan` / `tianyan-dark` theme ids, localStorage keys and lock names (renaming would reset saved choices), the `tianyan.ai` domain and everything tied to it (DNS, certificates, Caddy, Keycloak, build-time API base URL, Edge hosts), the Login hero headline "Industrial Vision & Edge AI", docs and backend identifiers.
- Verification: `npx tsc --noEmit` clean. `npm test` 176 pass, `npm run build` ok. Nothing opened in a browser.
- Deployed from a clean HEAD worktree (`ce5fcc7`), image `ai-frontend-v2:0.1.61-srt` (built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai`) on 100.6: container healthy, `https://tianyan.ai/` 200, served HTML carries the new title; compose saved as `docker-compose.yml.bak-0.1.60-srt`. ai-service unchanged (0.1.47).

### 2026-12-03 (Dashboards: Live widgets play each Edge's own camera; Phase 14 + ai-service) — Deployed 2026-12-03 (ai-service 0.1.47, frontend 0.1.60, platform 0.1.112)

- Report (user, with the Live widget dialog): the camera list mixes the cameras of every Edge and stores one `camera_key`, so a dashboard shown on another Edge asks that Edge for a camera it does
  not have and the widget shows an error. Cause confirmed in `edge-agent/web/display.html` (`startLive` plays `w.camera_key` as is) and the dialog (`cameraKeys` is the union over Edges).
- Design: a dashboard is a template shown on many Edges, so a Live widget can say "the Nth camera of each Edge" (`camera_slot`). The backend resolves it per Edge before the Edge pulls the dashboard
  (`dashboard_edge_cameras.go`, in `GET /v1/edge/dashboards`), so **the Edge display and the agent are unchanged: no edge-agent release.** "Camera N" is the Edge's enabled cameras in natural name order
  (cam2 before cam10; the same rule in the editor, `lib/liveCameras.ts`).
- Backend: a Live widget with `camera_slot` N gets the Edge's Nth camera, or is left out when the Edge has fewer; **a Live widget that names a camera the Edge does not have is also left out** (it was made for
  another Edge and can only fail there), which stops the errors on existing dashboards as soon as ai-service is deployed. Other widgets and dashboards without Live widgets are returned byte for byte.
  The version string the Edge compares gets a short digest of its cameras, so the display redraws when the Edge gains or loses a camera. Saving a dashboard now refuses a `camera_slot` that is not a
  whole number from 1 to 64 and a `camera_key` that is not a short string. 10 tests; the out-of-range rule was removed on purpose and the test failed (it is the rule that prevents an index panic).
- Frontend: the Live widget's camera choice has two groups, **Auto: Camera N of each Edge** and **One specific camera** (with a warning that only an Edge that has it shows the widget); the
  placeholder says "Camera 2 of each Edge". New **Live cameras** menu in the dashboard toolbar: add one Live widget for each camera position, and turn the Live widgets that name one camera
  into positions (the position is the camera's place on the first Edge that has it; a camera no Edge reports is left alone and listed). 7 tests.
- Verification: `go build`, `go vet`, handler tests pass (only the known `quicksetup` failure in the whole suite); frontend `npm test` 176 pass, `tsc`, eslint and `npm run build` clean. Not opened in a browser and no
  dashboard was changed in production.
- Deployed from a clean HEAD worktree (`6781aab`), no migration. ai-service 0.1.47 on 100.5: `/health` 200, `.env` kept as `.env.bak-0.1.46`; anonymous GET `/v1/edge/dashboards` and POST/PUT on project dashboards still answer 401 through the gateway. Frontend `ai-frontend-v2:0.1.60-srt` on 100.6 (built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai`, checked in the bundle): healthy, `https://tianyan.ai/` 200, compose saved as `docker-compose.yml.bak-0.1.59-srt`. Read-only look at production dashboards: **Main** is shown on 2 Edges with 8 fixed Live widgets (`cam01` to `cam08-curing-unit3`), so on the other Edge those 8 are now left out instead of failing, until they are made positions; `test1` is shown on every Edge with a fixed `cam01`; `TEST` and `test` have 1 and 2 fixed widgets. Nothing was changed in them. The Edge endpoint was not called (it needs an Edge token), so the per-Edge resolution is covered by the unit tests only.
- Limitations: positions depend on the cameras being named in a sensible order; renaming a camera on an Edge can move it to another position. The number of Live widgets is the author's choice: an Edge with
  more cameras than the dashboard has widgets shows only the first ones. The editor shows one placeholder per widget, not what a particular Edge will show.

### 2026-12-03 (Dashboards: Open display button for an Edge's :9090/display page; Phase 14) — Deployed 2026-12-03 (frontend 0.1.59, platform 0.1.111)

- Request (user): on the dashboards page, a button that opens the Edge's `:9090/display` with three choices of address. A dashboard set to "Show on Edge" is rendered by the
  Edge at that page; there was no way to open it from here.
- Question (user): must a dashboard be mapped to an Edge like a workflow? No. A dashboard is a template each Edge renders from its own last 3 hours of Events
  (`edge-agent/local_display.go`), so one dashboard can serve many Edges; the existing "Show on Edge" setting is the mapping (`edge_display`: enabled, and the Edges picked,
  none picked = every Edge of the project), and an Edge pulls only the dashboards that map to it (`ShownOnEdge`). A strict 1:1 would force a copy of the dashboard per Edge.
  The button follows that mapping: `edgesShowingDashboard` applies the backend's rule (not enabled lists none; enabled with none picked lists every Edge; otherwise only the picked
  ones), 3 more tests.
- Delivered: **Open display** in the dashboard toolbar (`OpenEdgeDisplay`), a dropdown listing the Edges this dashboard is shown on, each with three links that open in a new tab:
  **Network IP** (the address the Edge reported in its heartbeat, `http://<ip>:9090/display`), **This host** (the host the page was opened from, `location.hostname`) and
  **127.0.0.1** (a browser running on the Edge). A link that cannot be built is shown disabled with the reason; when the dashboard is not shown on any Edge the menu says to turn on Show on Edge first.
  `lib/edgeDisplayUrl.ts` builds the URLs and treats the Edge's address as untrusted: only a real IPv4 or IPv6 address is accepted (6 tests, including values such as
  `1.2.3.4/evil`, `1.2.3.4@evil.com` and `javascript:` that must be refused). Links carry no credentials; the Edge's own sign-in asks for them.
- My reading of the three choices, to be confirmed: "ip network" = the Edge's reported IP, "location" = the host of the page being viewed, "127.0.0.1" as written.
- Verification: frontend `npm test` 169 pass, `tsc`, eslint and `npm run build` clean. Not opened in a browser, and no Edge's display page was opened from it.
- Deployed from a clean HEAD worktree (`a08fa52`), frontend only: `ai-frontend-v2:0.1.59-srt` on 100.6 (built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai`, checked in the bundle): healthy, `https://tianyan.ai/` 200, the bundle contains "Open display", compose saved as `docker-compose.yml.bak-0.1.58-srt`. Not opened in a browser.
- Limitations: the port is fixed at 9090 (the Edge agent's default). The app is served over https and the link is plain http to the Edge, which a browser allows for a link opened in a new
  tab. "This host" points at the gateway host when the page is opened through it (`tianyan.ai`), which serves no :9090 display: it is useful only from a browser on the Edge or on a host that
  also serves the Edge's page.

### 2026-12-02 (Zone editor: one frame for all zones; frontend) — Deployed 2026-12-02 (frontend 0.1.58, platform 0.1.110, same release as the duplicate-node cleanup above)

- Request (user, with a screenshot of a camera with two zones): every zone had its own copy of the camera picture, so ten zones would be ten pictures. Now there is one.
- `ZoneEditor` (used by the Cameras node's zone modal and by a plain Camera node) shows a single `ZonesCanvas`: all zones drawn on the one frame, each with its colour and
  name; the zone being drawn shows its numbered points and takes the clicks, the others are lighter. The zone being drawn is chosen from the list under the picture or by
  clicking its name on the frame; **Add zone** adds an empty zone and selects it (before, it added a full-frame box, which stacks badly with many zones). Full, Center,
  Undo and Clear act on the zone being drawn. Name, dwell, trigger mode and delete stay per zone, in a compact list with each zone's point count. A zone with fewer than
  three points is flagged (the Edge refuses it) and the modal's **Save zones** stays off until it is finished or removed.
- `lib/workflowEditor/zones.ts` (centroid for the label, point counts, which zone is active) with 3 tests. The Measure ROI editor still uses the single-polygon canvas.
- Verification: frontend `npm test` 160 pass, `tsc`, eslint and `npm run build` clean. Not exercised in a browser: how it feels to click, and that the names sit where
  expected on a real frame, still has to be looked at.
- Deployed from a clean HEAD worktree (`ac15481`), frontend only: `ai-frontend-v2:0.1.58-srt` on 100.6 (built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai`, checked in the bundle): healthy, `https://tianyan.ai/` 200, compose saved as `docker-compose.yml.bak-0.1.57-srt`. This release also carries the duplicate-node cleanup. Not exercised in a browser.
- Limitations: points cannot be dragged yet (undo and redraw); zones that overlap share the click to the zone being drawn, so a different zone is chosen by its name
  on the frame or from the list.

### 2026-12-02 (Cameras node: clean up the doubled draft left by the interrupted conversion; frontend) — Deployed 2026-12-02 (frontend 0.1.58, platform 0.1.110)

- Report (user): the "Convert to a Cameras node…" banner was gone. Read-only check of production: `curing-unit-3`'s saved draft (saved 14:03) holds **8 Camera nodes and one
  Cameras node with the same 8 cameras**, the state the 0.1.56 Save node left. The convert banner is shown only while there is no Cameras node, so it hid itself.
  The published version and the running deployment were not touched.
- My mistake: the advice after the 0.1.57 fix said to refresh first and then press Save draft. Refreshing reloads the saved (doubled) draft and drops the removals that
  were only in the editor, so Save draft then had nothing to save. The right order was Save draft first (or delete the 8 old Camera nodes by hand and save).
- Fix: `planDuplicateCameraCleanup` finds Camera nodes that repeat a camera the Cameras node lists under the same name (the Cameras node is the one edited since, so it wins) and Node
  Setup shows a warning banner with **Remove N duplicates** (one undo step; then Save draft). Camera nodes that repeat nothing are left alone. 3 tests.
- Verification: frontend `npm test` 157 pass, `tsc` and eslint clean on the touched files. Not exercised in a browser.

### 2026-12-02 (Cameras node: saving the converted node left the old Camera nodes in the saved draft; frontend) — Deployed 2026-12-02 (frontend 0.1.57, platform 0.1.109)

- Report (user, converting a workflow): saving the new Cameras node showed `cameras[0].camera_key: camera cam01-curing-unit3 is configured more than once`.
- Cause: the per-node "Save node" stores one node onto the last saved draft and, by design, leaves other unsaved edits (including removals) unsaved. A conversion
  removes the Camera nodes in the editor and adds the Cameras node, so saving only the Cameras node stored it next to the still-saved Camera nodes: every camera was
  listed twice. The backend was right to refuse that draft. My earlier tests covered the conversion and the backend expansion, not this save path. The inconsistent
  draft was saved (a draft save does not validate the graph), so it stays until the workflow is saved in full; nothing was published and no deployment was touched.
- Fix: the draft built by "Save node" moved to `lib/workflowEditor/saveNode.ts` (`draftWithSavedNode`, tested). Saving a Cameras node now also saves the removal of the
  Camera nodes the editor no longer has (and their edges); other nodes and edits are handled as before. 8 tests; with the rule disabled two of them fail.
- Verification: frontend `npm test` 154 pass, `tsc` and eslint clean on the touched files. Not exercised in a browser.
- Deployed from a clean HEAD worktree (`186488a`), frontend only: `ai-frontend-v2:0.1.57-srt` on 100.6 (built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai`, checked in the bundle), healthy, `https://tianyan.ai/` 200, compose saved as `docker-compose.yml.bak-0.1.56-srt`. Not exercised in a browser.
- For a workflow already in that state: **Save draft** (the full save at the top) writes the removals and the draft is consistent again.

### 2026-12-02 (Cameras node, batch 3 of 3: convert existing workflows, Measure, logic generator; Phase 14 + ai-service) — Deployed 2026-12-02 (ai-service 0.1.46, frontend 0.1.56, platform 0.1.108)

- Convert: a workflow with an Edge that lists its cameras as Camera nodes shows a banner with **Convert to a Cameras node…**. `planCameraConversion`
  (`lib/workflowEditor/convertCameras.ts`) keeps each camera's old node key as its name in logic, its camera and its zones, puts the Cameras node where the
  first Camera node was, and makes one set of settings: the most common value, with a warning naming the differing nodes (a tie takes the first node's).
  It refuses, changing nothing, when there is no Edge, a Camera node reads direct RTSP or points at another Edge, the same camera is used twice, a name is
  not a valid key, or no camera is chosen; a node with no camera is dropped with a warning; settings the Cameras node does not keep are listed
  (`binding_key` that only repeats the node key is not, it is a leftover of the first editor). `ConvertCamerasDialog` shows the table, the settings and the
  warnings before it happens; `replaceNodes` makes it one undo step. Nothing is saved or published by converting.
- Measure: `runtimeCameraNodes` lists plain Camera nodes and one entry per switched-on camera of a Cameras node (by `node_key`, on the workflow's Edge), used by
  the camera choice and the ROI editor's still frame. The backend needed no change (it validates the expanded definition); a test shows a switched-on camera is
  accepted and a switched-off one refused.
- Logic generator: `draftForLogic` expands the saved draft before `logic-context` and `generate-code`, so the generator sees the cameras and zones of a Cameras
  node (an unexpandable draft is used as it is and lists no cameras). Tested with the real context builder.
- Real data (read-only): the live drafts of all workflows were exported to a folder outside the repository, converted with the real converter and serializer, and
  `TestRealWorkflowsConvertToTheSameRuntimeDefinition` (skipped unless `CAMERAS_REAL_DIR` is set; it holds no data) expanded each: for all six workflows that have an
  Edge and cameras (chemical-out, sizemark-ocr, sizemark-ocr-tl5, **curing-unit-3 and curing-unit-7 with 8 cameras each**, batchup-3) the cameras (names, camera,
  zones, settings), the other nodes, the bindings to main and the validation result are identical to what the runtime has now. Curing-Unit 3 and 7 converted with no
  warnings (all their settings agree). A copy with a zone removed and a camera renamed made the test fail. Five workflows without an Edge were skipped.
- Verification: `go build`, `go vet`, `go test ./...` (only the known `quicksetup` failure), frontend `npm test` 145 pass, eslint and `tsc` clean. Not exercised in a browser.
- Deployed from a clean HEAD worktree (`218332e`), no migration. ai-service 0.1.46 on 100.5: `/health` 200, `.env` kept as `.env.bak-0.1.45`; anonymous GET logic-context, POST generate-code and POST validate answer 401 through the gateway. Frontend `ai-frontend-v2:0.1.56-srt` on 100.6 (built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai`, checked in the bundle): healthy, `https://tianyan.ai/` 200, the bundle contains "Convert to a Cameras node", compose saved as `docker-compose.yml.bak-0.1.55-srt`. Nobody has used the convert button in a browser yet.
- Not done on purpose: no workflow was converted. Deploy's republish check was left alone (the version hash already deduplicates an identical definition). Converting
  changes the node ids, so the first publish after converting is a new version of the same runtime content; deploying it restarts that Edge's deployment, so do it
  at a time the detection may pause (Curing-Unit 3 is running).

### 2026-12-02 (Cameras node, batch 3 item 0: vision normalization counts the Cameras node; ai-service) — Deployed 2026-12-02 (ai-service 0.1.45, platform 0.1.107)

- Found while listing batch 3: `normalizeVisionWorkflowRuntime` decides a workflow is a vision workflow from a Camera node plus a Model node and then forces
  `runtime.backend = deepstream`, empties the packages and gives a primary model its defaults (`stage`, `task`, `track=false`). It did not count a Cameras node,
  so a Cameras + Model draft got none of that on the backend. Batch 2 hid it because the editor's own serializer already sets `deepstream`; a draft that did not
  come through the editor, or a model without `track`, would have been left as stored.
- Fix: the normalization counts `cameras` as a camera. Test `TestVisionNormalizationCountsACamerasNode` (Cameras + Model becomes deepstream with no packages and keeps
  the Python version, the primary model gets its defaults, the expanded definition keeps the runtime, Cameras without a Model changes nothing); the fix was removed on
  purpose and the test failed.
- Verification: `go build`, `go vet`, handler tests pass. Backend only, no migration.
- Deployed from a clean HEAD worktree (`b494b08`), backend only, no migration: ai-service 0.1.45 on 100.5, `/health` 200, `.env` kept as `.env.bak-0.1.44`; anonymous POST validate and POST versions still answer 401 through the gateway. No workflow uses a Cameras node yet, so nothing existing changes.

### 2026-12-02 (Cameras node, batch 2 of 3: the editor; Phase 14 + ai-service) — Deployed 2026-12-02 (ai-service 0.1.44, frontend 0.1.55, platform 0.1.106)

- Delivered: the `cameras` tool is registered (ai-service tool registry), so a workflow that has an Edge offers **Cameras** in Node Setup instead of
  **Camera** (a workflow without an Edge keeps Camera; one Cameras node per workflow). A new draft of a workflow with an Edge is seeded
  with Cameras, Model and Event. `CamerasConfig`: shared settings (transport, FPS, reconnect seconds), and a table of the Edge's cameras (on/off, name in
  logic `camera-N`, zone count, status, Zones button); a camera new on the Edge appears switched off; one the Edge no longer reports is flagged and can be
  removed. `CameraZonesModal`: opened from a row and fixed to that camera (no camera chooser), the existing `ZoneEditor` over one still frame
  (captured on open), edits kept until Save. `lib/workflowEditor/cameras.ts` holds the rules (merge with the Edge's list, node keys with the same
  smallest-free rule as the backend, problems before deploy), tested. Deploy is blocked with a reason when no camera is on or an enabled one is
  gone from the Edge. Duplicate and Change Edge empty a Cameras node's list (the cameras were the old Edge's) and keep its settings. Errors the backend
  reports on an expanded camera show on the Cameras node with the camera named (`camera-2: zones: DeepStream camera requires at least one detection zone`).
- Contract test: `testdata/cameras_editor_definition.json` is produced by the frontend's own serializer (`toApiWorkflowDefinition`) for a Cameras node
  with two of three cameras on; `TestEditorSerializedCamerasNodeExpandsAndValidates` expands it and runs the backend validation. Writing it first showed
  that a vision workflow needs a zone on every enabled camera (an existing DeepStream rule), now visible as a "none" badge in the table and as a named error.
- Verification: `go build`, `go vet`, `go test ./...` (only the known `quicksetup` failure), frontend `npm test` 126 pass, eslint and `tsc` clean,
  `npm run build` passes. Not exercised in a browser or on a real Edge.
- Deployed from a clean HEAD worktree (`790238b`), no migration. ai-service 0.1.44 on 100.5: `/health` 200, `.env` kept as `.env.bak-0.1.43`. Frontend `ai-frontend-v2:0.1.55-srt` on 100.6 (built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai`, checked in the bundle): healthy, `https://tianyan.ai/` 200, the bundle contains the new table text ("Name in logic") and the SRT-only sign-in text, compose saved as `docker-compose.yml.bak-0.1.54-srt`. **The image also restores the SRT-only login page** (committed from the earlier uncommitted work): images 0.1.51 to 0.1.54 were built from a clean HEAD without it and so showed the password form again. `/v1/workflow-tools` now needs an authorization header through the gateway, so the registry listing was not checked live (it is covered by the unit tests). Nobody has used the Cameras node in a browser yet.
- Limitations: Measure nodes still list plain Camera nodes only (their camera choice and ROI do not see a Cameras node yet), as do the logic generator context and
  the older workflows: batch 3 converts existing Camera nodes and updates those readers. Until then do not mix a Measure node with a Cameras node.

### 2026-12-02 (Cameras node, batch 1 of 3: backend contract and expansion; Phase 14 + ai-service) — Deployed 2026-12-02 (ai-service 0.1.43, platform 0.1.105)

- Decision (user, 2026-12-02; ADR 012): authors get one Cameras node (shared settings + the Edge's cameras, each on or off with its own
  zones, zones drawn in a modal opened from the camera's row). The runtime contract does not change: `expandCameraGroups`
  (`handler/http/workflow_cameras.go`) replaces the node by one `camera` node per enabled camera, each bound to `main`, when a definition
  is validated or published. Published versions, the Edge manifest compiler and the Python tools see what they see today: no edge-agent
  release and no migration.
- Delivered (not visible to users yet): `expandCameraGroups`, `assignCameraNodeKeys` (a newly enabled camera gets the smallest free
  `camera-N`, stored at save, never renumbered or reused), `validateWithCameraGroups`; wired into save draft (keys), validate and publish
  (the expanded definition is what is stored). Changing a workflow's Edge now also empties a Cameras node's camera list.
  Errors are reported on the Cameras node: `no_enabled_camera`, `required`, `duplicate_camera_key`, `duplicate_tool_key`,
  `invalid_node_key`, `duplicate_cameras_node`. The `cameras` tool is deliberately NOT in the tool registry yet, so no editor offers it
  before batch 2.
- Verification: `go build`, `go vet`, handler tests pass. `TestExpandCameraGroupsMatchesTheCameraNodesTheRuntimeAlreadyKnows` builds the
  shape Curing-Unit 3 and 7 have today (per-camera node, `fps`, `reconnect`, `zones`, `edge_id`, `camera_key`, binding to main) as a
  Cameras node and asserts the expansion equals it node for node, edge for edge, and passes the existing graph validation; three rules
  were broken on purpose and the tests failed. Not run against the real definitions of those workflows (that is batch 3).
- Deployed from a clean HEAD worktree (`4c65399`), no migration, backend only: ai-service 0.1.43 on 100.5, `/health` 200, `.env` kept as `.env.bak-0.1.42`; anonymous POST validate, PUT draft and POST versions still answer 401 through the gateway. A definition with no Cameras node is returned byte for byte by `expandCameraGroups`, so every existing workflow validates and publishes as before; nobody has exercised a real validate or publish since the deploy (needs a login).
- Limitations: a plain Camera node and a Cameras node can coexist in one definition (keys and camera_keys are checked against each other);
  the editor's Deploy dialog compares the published definition with the draft, which now always differs for a grouped draft, so it
  republishes on every deploy (the version hash deduplicates the identical definition, so no new version appears);
  engine files are named by the camera count (`.batchN`), so switching cameras on or off rebuilds the TensorRT engine on the Edge.

### 2026-12-02 (Workflow: change or clear a workflow's Edge from the list; Phase 14 + ai-service) — Deployed 2026-12-02 (ai-service 0.1.42, frontend 0.1.54, platform 0.1.104)

- Request: the Workflows list had no way to change a workflow's Edge or leave it empty, and 5 workflows had none. Decision: an Edge can be
  changed to another free Edge or cleared, only while nothing of the workflow is deployed. This replaces "locked after creation";
  workspace invariant 4 in `CLAUDE.md` says so.
- Backend: `PUT /workflows/{key}/edge` now moves or clears (`edge_id: ""`). It is refused (409) while any deployment of the workflow is not
  removed, when the Edge already has a workflow, or when the draft changed since it was read. The draft is rewritten in the same
  statement (`SetWorkflowEdge`, locked on `updated_at`): Edge-camera nodes lose `camera_key` and `zones` and point at the new Edge (or lose
  `edge_id`); direct RTSP and non-camera nodes are left alone. Clearing frees the Edge at once (the unique index). No migration.
- Frontend: a pencil on each row opens `EditEdgeDialog` (current Edge, free Edges, "No Edge"), with a warning of how many Camera nodes
  will lose their camera and zones. Deploy for a workflow without an Edge still asks for a free one, through the same route.
- Verification: `go build`, `go vet`, handler/usecase/edge tests pass (`retargetCameraEdge`, live-deployment refusal, taken Edge, changed
  draft); `TestPostgresWorkflowEdgeRules` runs the move, the stale-draft conflict and the clear on a throwaway PostgreSQL 16. Frontend
  `npm test` 115 pass, eslint clean, `tsc` clean. Not exercised in a browser.
- Deployed from a clean HEAD worktree (`800ad26`), no migration. ai-service 0.1.42 on 100.5: `/health` 200, `.env` kept as `.env.bak-0.1.41`; an anonymous PUT `/edge` and DELETE through the gateway answer 401. Frontend `ai-frontend-v2:0.1.54-srt` on 100.6 (built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai`, checked in the bundle): healthy, `https://tianyan.ai/` 200, the dialog text is in the served chunk, compose saved as `docker-compose.yml.bak-0.1.53-srt`. The first frontend build failed on a Google Fonts download (the `next/font` fetch at build time is flaky from this network) and passed on a retry. Nobody has used the dialog yet.
- Limitations: a workflow with an Edge but a deployment that is stopped (not removed) still blocks the change until the deployment is
  removed; Live Monitor and Measure still read the Camera node's own `edge_id`.

### 2026-12-02 (Workflow: one Edge, one workflow; Phase 14 + ai-service) — Deployed 2026-12-02 (ai-service 0.1.41, frontend 0.1.53, platform 0.1.103)

- Decision (user, 2026-12-02): a workflow is made for one Edge and stays on it, and Deploy needs no Edge or camera choice. Workspace
  invariant 4 in `CLAUDE.md` was changed to match.
- Backend: migration `041_workflow_edge.sql` adds `workflows.edge_id` and a partial unique index `idx_workflows_edge_live` (one
  live workflow per Edge; an archived workflow frees it). It backfills existing workflows whose Camera nodes all name one Edge of the
  same project (oldest wins an Edge; ambiguous, camera-less and non-UUID cases stay unassigned) and is safe to re-run.
  `POST /workflows` now requires `edge_id` (an Edge of the project, not already taken: 422/404/409; a duplicate `workflow_key` is
  now a 409 too, which lets the frontend's suffix retry work). New `PUT /workflows/{key}/edge` gives a legacy workflow its Edge once.
  Save draft, validate and publish pin every Edge-camera node to the workflow's Edge (`lockCameraEdge`; a node on another Edge also
  loses its `camera_key`). `POST /workflow-deployments` takes `edge_id` as optional and uses the workflow's own Edge (a different one
  is 422). The Edge admin actions (unassign, move to another project, delete) are refused with 409 while a live workflow holds the Edge.
- Frontend: Create and Duplicate pick a free Edge (`EdgePicker`; one free Edge is preselected, none free shows why). Duplicate points
  the copy's Camera nodes at the new Edge and still clears zones and the camera. The Camera node shows its Edge read-only. Review &
  Deploy lost the Edge picker and the Camera bindings step; it asks for a camera in Node Setup if a Camera node has none, and a
  legacy workflow without an Edge is asked once to take a free one before anything is published. The list shows each row's Edge.
- Verification: `go build`, `go vet`, `go test ./...` (only the known `quicksetup.TestGenerateLogicCodeRunsTheDryRun` failure remains);
  new tests for the usecase, the Edge admin guard, the pin and deployment-Edge rules (both broken on purpose and caught) and an
  anonymous-401 test; `TestPostgresWorkflowEdgeRules` runs the real SQL on a throwaway PostgreSQL 16 with every migration applied
  (set `WORKFLOW_TEST_DSN`), including last round's delete SQL. Frontend `npm test` 114 pass, eslint clean, `tsc` only the known
  `LayoutProps` error. Not exercised in a browser or against the production database.
- Deployed from a clean HEAD worktree (`8e7ee68`). Database backed up first (`~/db-backups/ai_db-pre-041-20261202-0302.dump` on 100.4, 19.9 MB, `pg_restore -l` readable), then `./migrate` from the 0.1.41 image through compose: `schema_migrations` now ends at `041_workflow_edge.sql`. The backfill assigned 6 of the 11 workflows (chemical-out to mixing#6, sizemark-ocr to edge, sizemark-ocr-tl5 to edge-8gb-tl5, curing-unit-3 to Curing-Unit 3, batchup-3 to 1261M7X, curing-unit-7 to Curing-Unit 7); the 5 left without an Edge are `test` (twice), `work-test-1`, `work-test-1-multimodel-canary` and `chemical-bag-detection`. ai-service 0.1.41 on 100.5: `/health` 200, `.env` kept as `.env.bak-0.1.40`; anonymous DELETE, PUT `/edge` and POST on `/workflows` answer 401 through the gateway. Frontend `ai-frontend-v2:0.1.53-srt` on 100.6 (built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai`, checked in the bundle): healthy, `https://tianyan.ai/` 200, the new picker text is in the served chunk, compose saved as `docker-compose.yml.bak-0.1.52-srt`. Nobody has created, duplicated or deployed a workflow through the new flow yet.
- Limitations: a legacy workflow cannot deploy until it is given an Edge; the Edge can be changed or cleared only while nothing is deployed (see the entry above); an Edge that is offline still counts as taken when it has a workflow; other Edge-aware code (Live Monitor, Measure) still reads the Camera node's own `edge_id`.

### 2026-12-01 (Workflow: delete a workflow; Phase 14 + ai-service) — Deployed 2026-12-02 (ai-service 0.1.40, frontend 0.1.52, platform 0.1.102)

- The backend had no way to remove a workflow. New `DELETE /v1/projects/{key}/workflows/{workflow_key}` (project owner or admin,
  `ProjectActionDelete`; members get 403). Rules in `workflow.UseCase.DeleteWorkflow`: a workflow with any deployment that is not
  `removed` is refused with 409; one that was never deployed is hard-deleted (versions, sessions, executions cascade); one that
  has only removed deployments is archived (`status=archived`, already hidden from the list) because deployments and their
  Events reference its versions with `ON DELETE RESTRICT`. Response `{"data":{"outcome":"deleted"|"archived"}}`.
- New repository methods `CountWorkflowDeployments` and `DeleteWorkflowIfUnused` (the delete re-checks for deployments in the
  same statement, so a deployment created mid-request falls back to archive). Route and handler live in the new
  `workflow_delete_handler.go`; `workflow_handler.go` only gains the one registration line.
- Frontend: a trash button next to Duplicate on each Workflows row, `DeleteWorkflowDialog` explains the two outcomes, a 409
  or 403 is shown in the dialog.
- Verification: `go build`, `go vet`, `go test` for the handler, workflow usecase and repository packages pass; 4 new usecase
  cases and an anonymous-401 handler test; the live-deployment guard was disabled on purpose and the test failed. Frontend
  `npm test` 107 pass, eslint clean, `tsc` only the known `LayoutProps` error. The SQL was not run against a real database
  and nothing was clicked in a browser.
- Deployed from a clean HEAD worktree (`ecb61f7`, no migration). ai-service 0.1.40 on 100.5: `/health` 200, previous `.env` kept as `.env.bak-0.1.39`. Frontend `ai-frontend-v2:0.1.52-srt` on 100.6 (built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai`, checked in the bundle): healthy, `https://tianyan.ai/` 200, the dialog text is in the served chunk, compose saved as `docker-compose.yml.bak-0.1.51-srt`. An anonymous DELETE through the gateway answers 401, so the route exists. No real delete was run (it needs a login), so the SQL has still never run against the production database.
- Limitations: an archived workflow keeps its `workflow_key`, so a new workflow cannot reuse that key (the UI retries with a
  suffix); an archived workflow is still reachable by its direct URL; the 403 for a plain member is enforced by `CanDo` and
  not covered by a handler test.

### 2026-12-01 (Workflow: duplicate a workflow for another Edge, zones cleared; Phase 14) — Deployed 2026-12-01 (frontend 0.1.51, which also ships 0.1.50; platform 0.1.101)

- Need: a project with several Edges, each camera at a different angle, so zones cannot be shared. Decision: keep one workflow
  per Edge, and add a copy that saves rebuilding models and logic. Frontend only; no backend change (create + save-draft
  endpoints already validate and reject plaintext secrets).
- Delivered: a Duplicate button on each row of the Workflows list opens `DuplicateWorkflowDialog` (name defaults to
  "<name> (copy)"). `duplicateWorkflow` reads the source fresh, creates the new workflow, then saves the copied draft.
  `lib/workflowEditor/duplicate.ts` (`duplicateDraft`) removes `zones`, `edge_id`, `camera_key` and `rtsp_url` from camera
  nodes' config and marks them incomplete; models, logic blocks, event config and edges are copied as they are.
- Verification: `lib/workflowEditor/duplicate.test.ts` (5 pass), `npm test` 107 pass, eslint clean on the changed files,
  `tsc --noEmit` shows only the known `LayoutProps` codegen error. Not exercised in a browser.
- Deployed from a clean HEAD worktree (`912e591`), image `ai-frontend-v2:0.1.51-srt` built with `NEXT_PUBLIC_AI_API_BASE_URL=https://tianyan.ai/api/ai` (a build without that argument falls back to the retired `ai.dxfa.srt`; checked in the bundle). Container healthy on 100.6, `https://tianyan.ai/` 200, the new button text is in the served chunk; previous compose saved as `docker-compose.yml.bak-0.1.49-srt`. Also ships the Events thumbnail fix (0.1.50). No one has clicked Duplicate in a browser yet.
- Limitations: same project only; copies the draft (not a published version); no versions or deployments are copied. Logic
  code or Measure ROI that refer to the old zone names or geometry are copied unchanged and must be reviewed. If the
  copy fails after the workflow is created, an empty workflow remains (the backend has no delete).

### 2026-12-01 (SSO: opt-in auto-provisioning; Phase 1.1 + ai-service) — Deployed 2026-12-01 (ai-service 0.1.39, platform 0.1.100)

- Symptom: a Keycloak login passed the role gate but ended `sso: login outcome=not_registered` because no platform user had the
  person's employee number. New setting `OIDC_AUTO_PROVISION` (default `false`, so behavior is unchanged until it is set):
  when true, `SSO.resolveUser` creates the user (`SSO.provision`) with the employee claim as `employee_id`, the `name` or
  `preferred_username` claim (capped at 100 runes) as the name, a random bcrypt password nobody knows, no admin flag, and binds the
  Keycloak `sub` immediately. No project membership is granted. An employee number that exists as an inactive user is never
  reused (`conflict`); no employee claim still gives `not_registered`.
- Verification: `go build`, `go vet`, `go test ./internal/usecase/auth ./cmd/api` pass; 7 new tests in `sso_provision_test.go`
  (off by default, creates a non-admin bound user, second login reuses it, role still required, claim required, inactive number
  not reused, name fallback/cap); the off-by-default guard was mutated and the tests failed. `go test ./...` has one failure
  outside this change: `quicksetup.TestGenerateLogicCodeRunsTheDryRun` (index out of range, package untouched).
- Not exercised against the real Keycloak. To enable: set `OIDC_AUTO_PROVISION=true` in `~/.env` on 192.168.100.5 and recreate
  ai-service. ADR 011 amended; `.env.example` documents the setting.
- Limitation: every person with the `tianyan` role can now create an account; admins still decide project access.
- Deployed: image `ai-service:0.1.39` from a clean worktree of 2c93f22 to 192.168.100.5; `~/.env` backed up as `.env.bak-0.1.38`,
  `OIDC_AUTO_PROVISION=true` set; health 200, log `SSO enabled`. Frontend 0.1.50 is committed but not deployed.

### 2026-11-30 (Events: evidence thumbnail no longer reloads every poll; Phase 14) — Deployed 2026-12-01 with frontend 0.1.51 (frontend 0.1.50, platform 0.1.99)

- Symptom: the Snapshot in an expanded Events row flickered or vanished. Cause: `EventRow` polled `/evidence` every 3 s
  until a video appeared, and every poll returned a fresh presigned URL, so `<img src>` changed each time and the
  ~800 KB file was re-downloaded; events with no video polled forever. Objects and uploads were healthy (MinIO holds
  the files, Edge uploads returned 201; the 404-then-201 pairs are the Edge racing event ingestion and are harmless).
- Fix: `lib/mergeEvidence.ts` keeps an unchanged ready item (and its URL) across polls; polling depends only on
  `open`, stops when a video is ready or after 2 minutes (`shouldPollEvidence`). `lib/mergeEvidence.test.ts`: 4 pass.
- Verification: `tsc --noEmit` shows only the known `LayoutProps` codegen error; not exercised in a browser.
- Limitation: a kept URL expires after 15 min; reopening the row re-lists. Dashboard EvidenceCell unchanged.

### 2026-11-30 (Edge Registry: rename an Edge; Phase 14 + ai-service) — Deployed 2026-11-30 (ai-service 0.1.38, frontend 0.1.49, platform 0.1.98)

- New `PATCH /v1/admin/edges/{edge_key}` (`{"name": ...}`, system administrator only) changes only the display name: trimmed, 1-100
  characters, no control characters (`edge.UseCase.Rename`, `postgresEdgeRepo.UpdateEdgeName`). `edge_key` (identity), token,
  assignment and access are untouched; a heartbeat never writes `name`, so the new name sticks.
- Edge Registry cards get a pencil: inline edit with save/cancel, Enter/Escape, the backend error shown inline. New
  `lib/edgeName.ts` mirrors the server rule so bad names are caught before the request.
- Verification: `go build`, `go vet`, usecase/handler/repository tests pass, including 2 new usecase tests and an authorization
  test (anonymous 401, non-admin 403 on the new route); `tsc` clean (only the known `LayoutProps` note), 3 new frontend tests,
  eslint clean on the touched files. The trim and control-character guards were broken on purpose and their tests failed.
  Deployed from a clean HEAD worktree (no migration): ai-service healthy on 100.5 (`/health` 200, no errors in the first logs),
  frontend healthy on 100.6 (`/` 200, `/admin/edge-registry` 200, `/release` 404). The new route answers an anonymous PATCH with 401.
  An actual rename by an admin was not exercised and nothing was viewed in a browser.
- Limitation: the name on the Edge's own `:9090` config page is separate and is not changed by this.

### 2026-11-30 (edge-mcp: MCP server for the Edge Agent, stdio; restart-deployment endpoint) — In Progress, not deployed (edge-agent 1.9.54, platform 0.1.97)

- New separate binary `edge-agent/cmd/edge-mcp` (stdlib only, MCP `2025-06-18`, stdio). A thin client of the agent's local
  API on `127.0.0.1:9090`, so it stays behind the same Basic Auth (`EDGE_MCP_PASSWORD` = the agent `WEB_PASSWORD`); it
  holds no device token, and refuses a non-loopback `EDGE_MCP_URL` unless `EDGE_MCP_ALLOW_REMOTE=1`.
- Tools: `edge_status`, `edge_config` (camera URLs reduced to scheme+host, never credentials), `live_cameras`,
  `discover_gige`, `set_camera` (RTSP add/replace; dry run unless `confirm=true`; preserves every other config field, never
  touches GigE cameras, never echoes the URL), `restart_deployment` (dry run unless `confirm=true`), `snapshot_camera`
  (returns an MCP image).
- Agent: new `POST /api/deployments/{id}/restart` (`local_deployments.go`, behind Basic Auth). It reuses the revision-upgrade
  relaunch (`upgrading` + cancel) so no "stopped" is reported to the backend and the crash-loop counter is not touched; only
  a deployment in `running` can be restarted (409 otherwise, 404 if untracked).
- Agent: new `GET /api/cameras/{key}/snapshot` (`local_snapshot.go`, behind Basic Auth, one at a time): decodes the first frame of the
  newest *finalized* segment of the camera's rolling evidence buffer with GStreamer (software h264/h265, then NVIDIA decoders).
  The zone editor's own path is a browser-side WebRTC grab with no HTTP form, so it cannot be reused. Limits: RTSP cameras with a
  buffer only, picture a few seconds old (capture time returned in `X-Captured-At`), stale buffer refused with 409.
- Verification: `go build/vet ./...` clean; new tests pass (edge-mcp 10, agent 12). Each guard was broken on purpose and the
  test turned red (credential redaction, dry run, restart-as-stop, finalized-segment choice, garbage-JPEG check). On 81.230 the
  software h264 pipeline was run against a generated 1080p TS segment and produced a valid 1920x1080 JPEG; the NVIDIA
  decoder pipeline failed to preroll there (software path is first, so it is only a fallback), and h265 was not tried. `go test ./...` has one failure,
  `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk`, which also fails on a clean HEAD worktree (pre-existing, local
  events window restore). arm64 builds `artifacts/edge-mcp-linux-arm64-0.1.0` and `artifacts/edge-agent-linux-arm64-1.9.54` made; **neither is
  installed or run on a device**, so the endpoints and tools are not device-verified yet (`rule.md` rule 2).
- Installed 2026-11-30 on 192.168.81.230 as `~/edge-mcp/edge-mcp` (user `edge`, mode 0700, sha256 `15b69049...38ddb` matches the build; no sudo, no service). Smoke test over ssh stdio: initialize, tools/list (7 tools) and `live_cameras` against the real agent on 9090 returned the
  three streaming cameras; `edge_status` without a password was rejected with a credentials error. The agent on that Edge is still the older build, so
  `restart_deployment` and `snapshot_camera` are not available there until agent 1.9.54 is installed.
- Left: whether the evidence buffer actually exists and is fresh for a given camera on a real Edge (unknown: `/var/lib/edge-agent`
  is not readable by the `edge` user); install of agent 1.9.54 and edge-mcp on a device; an `ant` `mcp_servers` entry; limited-privilege service user.

### 2026-11-30 (Edge Registry shows the Edge IP with a :9090 link; fixes the 0.1.47 regression; Phase 14) — Deployed 2026-11-30 (frontend 0.1.48, platform 0.1.96)

- Edge Registry cards show the address the Edge reported on its last heartbeat (`last_heartbeat_ip`, already returned
  by `/v1/admin/edges`) and, for a plain IPv4 value only, a `:9090` link to the Edge local UI (`http://<ip>:9090`,
  new tab, `noopener`). Empty value shows a dash. `components/admin/edge-registry/EdgeCard.tsx`, `lib/edgeRegistryApi.ts`.
- **Regression fixed:** frontend 0.1.47 (the removed-node edge fix) was built from HEAD plus two files, but the source
  for 0.1.44-0.1.46 (Overview activity + Deploy heatmap, Release page/menu removal, Stop hidden on `remove_pending`,
  Live Monitor Start fix) had never been committed, so 0.1.47 silently dropped all of them in production. 0.1.48 is
  built from HEAD plus those files, so they are back, and they are now committed.
- Limitation: the IP is the heartbeat's `X-Forwarded-For` (else `RemoteAddr`), i.e. what the gateway/backend sees, not
  a value the Edge states itself; behind NAT it may not be the Edge LAN address. A value with a port (RemoteAddr form)
  shows as text without a link. Not viewed in a browser.

### 2026-11-27 (Deploy no longer fails on edges left by removed nodes; Phase 14) — Deployed 2026-11-27 (frontend 0.1.47, platform 0.1.95)

- Removing a node (`useWorkflowEditor.removeNode`) leaves its edges in the definition. Review & Deploy then showed
  `edges: edge source must be a tool node` (once per stale edge) because the backend rejects the whole draft.
  `toApiWorkflowDefinition` now drops any edge that does not connect two existing nodes before the definition is sent
  (`lib/workflowEditor/definition.ts`). New `lib/workflowEditor/definition.test.ts` (3 tests: stale edge dropped, one edge
  per tool node kept, reversed edge flipped).
- Verification: the 3 new tests pass; image built from HEAD plus only these two files. Not reproduced against the
  reporter's Workflow and not viewed in a browser, so whether their already-saved draft deploys cleanly is unconfirmed.

### 2026-11-27 (Event retention also deletes evidence objects; Phase 13) — Deployed 2026-11-27 (ai-service 0.1.37, platform 0.1.94)

- The hourly retention sweeper only deleted `workflow_events` rows; `event_evidence` rows went by `ON DELETE CASCADE`
  but the snapshot/crop/video objects stayed in MinIO as unreachable orphans. `PurgeExpired` now first deletes the
  objects of expired Events' evidence in batches of 200 (`ListExpiredEvidence` -> `storage.Delete` ->
  `DeleteEventEvidence`), then purges the Events. If a storage delete fails the sweep stops before purging, so the
  Events and their evidence rows stay and the next sweep retries. Dataset images imported from an Event are
  separate copies (`eventimport` uses `Copy`), so they are not affected.
- New: `EventRepository.ListExpiredEvidence/DeleteEventEvidence`, `UseCase.SetEvidenceStorage` (wired in `cmd/api/main.go`).
- Verification: `go build ./...`, `go vet` on the touched packages, and `internal/usecase/event` + `eventimport` +
  `repository` tests pass (2 new tests: batching over >200 rows, storage failure keeps rows). `go test ./...` shows
  one failure in `usecase/quicksetup` (`TestGenerateLogicCodeRunsTheDryRun`, Python dry run), a package this change
  does not touch; not confirmed on a clean tree.
- Limitation: objects already orphaned before this change are not cleaned up (no listing of MinIO against the
  database yet). Deployed to 100.5 from a clean HEAD worktree plus only the four changed files (no migration);
  container up, `/health` 200, no errors in the first logs. The first sweep that finds expired evidence has not
  been observed yet; previous image `0.1.36` and `~/.env.bak-0.1.36` are kept for rollback.

### 2026-11-26 (Deploy Status: no Stop button on remove_pending deployments; Phase 14) — Deployed 2026-11-26 (frontend 0.1.46, platform 0.1.93)

- `remove_pending` (stop/removal already requested, Edge acknowledgement missing) was missing from
  `TERMINAL_DEPLOYMENT_STATUSES`, so every such row kept a Stop button that does nothing (the backend ignores
  updates in that state). It is now in the set; only active deployments show Stop.
- Shipped on top of HEAD without the uncommitted `DeploymentList`/`DeployStatusTab` rework (HEAD's tab uses the same set).
- Limitation: the Edge `edge-8gb-tl5` never acknowledged ~16 removals (16-23 days old), so those rows remain
  `remove_pending`; the cause on the Edge Agent side is not investigated. Not viewed in a browser.

### 2026-11-26 (Overview Deploy heatmap from real deployments; Phase 14) — Deployed 2026-11-26 (frontend 0.1.45, platform 0.1.92)

- The Overview gets a "Deploy" card: a 12-month GitHub-style heatmap counting deployments per day by their
  `created_at` (`listDeployments`). New: `lib/deployHeatmap.ts` (+test), `components/projects/overview/DeployHeatmap.tsx`.
- Limitation: only creation time and current status exist, so there is no history of re-deploys or stops, and
  removed deployments are not returned. Verification: `npm test` 95 pass; image compiled; container healthy,
  `/` 200. Not viewed in a browser. The source for 0.1.44-0.1.45 and the Live Monitor fix is still uncommitted
  in the working tree alongside the overlay work.

### 2026-11-26 (Project Overview shows real Event activity; Release page and menu removed; Phase 14) — Deployed 2026-11-26 (frontend 0.1.44, platform 0.1.91)

- Overview now shows the project header plus real data from the existing Event endpoints: Events over time
  (24h hourly, 7d/30d daily, `POST .../events/analytics`), counts per Event type, and a "Project log" of the
  latest 50 Events (10 per page, no payloads) linking to Event History. New: `hooks/useProjectActivity.ts`,
  `components/projects/overview/{EventActivityChart,RecentEventsLog}.tsx`.
- Removed the `/release` page, `components/release/*`, `lib/releaseMock.ts` (all of it was seeded mock data) and the
  "Release Management" menu entry. `/release` now answers 404. Downtime and deploy-heatmap views were not carried
  over because there is no real source for them.
- 0.1.44 also carries the Live Monitor camera fix recorded below (HEAD does not contain it yet).
- Verification: `npm test` 92 pass; `tsc` clean apart from the known `LayoutProps` codegen note; `docker build`
  compiled; container healthy, `/` 200, `/release` 404. Overview not viewed in a browser.

### 2026-11-26 (Live Monitor: Start was disabled until the camera was switched by hand; Phase 14) — Deployed 2026-11-26 (frontend 0.1.43, platform 0.1.90)

- `LiveMonitorView` stored `cameras[0]?.id` in state at first render, but the camera list arrives later, so
  the id stayed `""` while the select displayed the first option, and Start (`!cameraId`) stayed disabled.
  The camera is now derived each render: the picked one if still reported, otherwise the first.
- Verification: `npx tsc --noEmit` clean; image built from a clean worktree of HEAD plus only this fix
  (the uncommitted live-overlay work was not shipped); container healthy, `:3002` answers 200.
  Not clicked through in a browser.
- Limitation: the same fix also sits in the working-tree copy of `LiveMonitorView.tsx`, which carries
  uncommitted overlay changes, so the source commit follows with that work.

### 2026-11-26 (Admin Settings page: logic generator address, model and key editable at runtime; Phase 10) — Deployed 2026-11-26 (ai-service 0.1.34, frontend 0.1.42); the generator itself is still failing until the operator saves a valid ant-queen key

- **Why:** the Logic Generator has been failing since 2026-11-25 08:58 (+07): ai-service logged `logic generation service returned status 401` on every call. The gateway at
  `https://llm.dxfa.srt/v1` is **ant-queen** (its 401 body, `invalid_api_key`, is ant-queen's, not Bifrost's as `deploy/LLM_GATEWAY_HTTPS.md` says), and the key in the host `~/.env` is no
  longer one it accepts. Fixing it meant editing `~/.env` over SSH and recreating the container. The operator decided to move runtime settings to an admin page.
- **Decision (operator):** every setting that can change at runtime moves to an admin Settings page; what the service needs before it can reach the database (DB, JWT/service/workflow
  secrets, storage, port) stays in the server environment, later possibly in a bootstrap `settings.json` written at first setup. **This slice moves only the Logic generator group**;
  Proxmox/node-exporter, OIDC and the limits are the next groups, one definition each in `internal/usecase/settings` `Definitions`.
- **Delivered (ai-service):** migration `040_platform_settings.sql` (`platform_settings`, `platform_settings_audit`); `internal/usecase/settings` (value order **database → environment → default**,
  validation, secrets sealed with AES-256-GCM bound to the key, 10 s cache dropped on every write; a database outage or an unreadable stored secret falls back to the environment);
  `/v1/admin/settings` GET, `/{key}` PUT/DELETE, `/logic-generator/test` POST, system admins only, authorized in the handler; every change writes an audit row (actor, action, before/after
  for plain settings, **no values for a secret**). `quicksetup` reads address, model, key and timeout through `WithConfigSource` on every request, so a saved key works without a restart.
  New env `SETTINGS_ENCRYPTION_KEY` (base64, 32 bytes); without it a secret cannot be saved (503) and the page says so. `LOGIC_GENERATOR_*` keep working as the starting point.
- **Delivered (frontend-v2):** `/admin/settings` (admin nav "Settings"), `lib/adminSettingsApi.ts`, `hooks/useAdminSettings.ts`, `components/admin/settings/SettingRow.tsx`. A secret is write-only
  (password input, "Set — type a new key to replace it"); Reset returns to the environment value; **Test connection** asks the gateway for `/models` with the saved key and reports accepted/rejected
  without echoing the response or the key.
- **Verification:** `go build`, `go vet` (changed packages), `go test ./...` pass except `TestDryRunCatchesRuntimeFailures`, `TestDryRunFeedsMeasurements` and `TestGenerateLogicCodeRunsTheDryRun`, which
  fail identically on a clean `HEAD` worktree (Python on this PC is broken). New tests: settings usecase (precedence, secret sealed at rest and never listed, no key → refused and nothing stored,
  stored secret that cannot be opened → environment, database outage → environment, invalid values, unknown key, audit contents), handler (401/403 on all four routes with nothing changed, 422/404/503),
  quicksetup (key and model re-read per request, rejected key reported without leaking it, cleared base URL wins over the constructor value). **Shown to fail:** with the secret masking removed
  `TestSecretIsSealedAtRestAndNeverListed` goes red. **Real Postgres 16 with all 42 migrations:** `TestSettingsRepositoryStoresAuditsAndRollsBack` (upsert, audit rows, a rejected audit row rolls the
  setting change back, delete) with `AI_TEST_DATABASE_DSN`. **Real binary boot** (after the 0.1.32 `duplicate name` lesson): the built `cmd/api` against that database, a stub object store and a stub
  gateway: `/health` healthy, the three routes in `/openapi.json`, 401 without a token, 403 for a non-admin, list shows source `environment`, Test connection with the stale env key → rejected, PUT the
  key → the next Test connection → accepted with no restart, the database row is a sealed envelope and the audit row has no values, the listing never contains the key, 422 for a bad URL/timeout,
  404 for `jwt_secret`, DELETE → back to `environment` and rejected again. Frontend: `tsc --noEmit` clean, `npm test` 92 pass.
- **Not verified:** the page in a browser (no rendered check; `npm run build` fails on this PC only because `next/font/google` cannot download fonts offline, same as any build here); the whole flow against
  the production database and ant-queen; the `ant-queen.digitalx.srt` name from **inside** the ai-service container (the host trusts its certificate, the container's trust store was not checked).
- **Deployed (after the operator's go-ahead; the operator had added `SETTINGS_ENCRYPTION_KEY` to the host `~/.env` themselves — the assistant only checked that it decodes to 32 bytes):**
  built both images from a **clean worktree of the commit** so the operator's uncommitted work (`workflow_handler.go`, the Edge/live frontend files) was not shipped. Before shipping, the built
  ai-service image was booted against a throwaway Postgres 16 and a stub object store: `/health` healthy, the three routes in `/openapi.json`, 401 without a token.
  ai-service: `docker save | gzip | ssh | docker load` to `192.168.100.5`, `./migrate` from the new image against the production database (state current, 42 files, so 040 applied; additive, 0.1.33 is
  unaffected by it), backups `~/.env.bak-pre-0.1.34` and `~/docker-compose.prod.yml.bak-pre-0.1.34`, `AI_SERVICE_IMAGE` set, compose uploaded (adds the `ant-queen.digitalx.srt` host entry; the host's
  previous compose was byte-identical to the repo's), `up -d --no-deps ai-service`. After: container running, RestartCount 0, `/health` healthy, SSO still enabled, no
  "SETTINGS_ENCRYPTION_KEY is not set" line, the settings routes in `/openapi.json` and 401 without a token on the host and through `https://tianyan.ai/api/ai`.
  Frontend: image `ai-frontend-v2:0.1.42` loaded on `192.168.100.6`, compose backup `docker-compose.yml.bak-0.1.41`, `FRONTEND_IMAGE=ai-frontend-v2:0.1.42 docker compose up -d frontend-v2`; container healthy, `/`
  and `/admin/settings` answer 200 on `:3002`. Rollback: ai-service `AI_SERVICE_IMAGE=…ai-service:0.1.33` in `~/.env` and `up -d --no-deps ai-service`; frontend `FRONTEND_IMAGE=ai-frontend-v2:0.1.41`.
- **Second defect, 2026-11-26 (ai-service 0.1.35):** with a valid key, Test connection said "Connected" but Generate logic failed (`logic generation service returned status 400`, shown as "failed to reach
  generation service"). ant-queen decodes chat requests with `DisallowUnknownFields` (`internal/provider/provider.go`) and the generator sent `response_format` and `chat_template_kwargs`, two llama.cpp-style
  extras ant-queen rejects. Both were removed from `chatRequest`; the system prompt already demands a JSON object and `extractJSONObject` reads it from the reply. **Not verified:** the model's real
  answers without `enable_thinking: false` (a reply with a thinking preamble may need a second attempt or more `max_tokens`), and the key's model allowlist, until someone generates once on production.
  New test `TestGenerationRequestIsAcceptedByAStrictGateway` (a fake gateway that rejects unknown fields like ant-queen); **shown to fail** with `response_format` put back
  (`json: unknown field "response_format"` → status 400, the production error). **Deployed to `192.168.100.5` the same day** after the operator's go-ahead (clean-worktree image, `.env` backup
  `~/.env.bak-pre-0.1.35`, `up -d --no-deps ai-service`): running, RestartCount 0, `/health` healthy, SSO still enabled, no warning about an unreadable saved secret. No real generation was run by the
  assistant (it has no saved key to use); the operator's retry is the check. Lesson: Test connection only checks `/models`; a generation request has its own shape, so test it too.
- **Third defect, 2026-11-26 (ai-service 0.1.36):** the operator's retry reached the model and failed with "generated code did not pass validation: model response was not a JSON object". Without
  `response_format` and `enable_thinking: false` (see above) the reply form is unknown; the raw reply was not logged by design, so the cause is **not proven**. Likely: a reasoning preamble, or the
  Python file instead of JSON. Changes: the user message ends with Qwen3's `/no_think` soft switch (the gateway takes no `chat_template_kwargs`); `max_tokens` 2048 → 4096; `<think>…</think>` is stripped
  before the JSON is read (an unterminated one means a cut-off reply); if there is no JSON object but the reply holds a `def main(event)` (fenced or bare) it is taken as the code and goes through the
  same safety, contract and dry-run checks (test: a reply importing `subprocess` is still rejected); and each reply logs **metadata only** (`finish_reason`, character count, completion tokens, whether a
  think tag was present) so a further failure can be told apart. Tests in `reply_forms_test.go`; **shown to fail** with the think stripping removed. **Deployed to `192.168.100.5` the same day** after the
  operator's go-ahead (clean-worktree image, `.env` backup `~/.env.bak-pre-0.1.36`): running, RestartCount 0, `/health` healthy, SSO enabled, no unreadable-secret warning. Not verified: a real generation
  (the operator's retry is the check; read the new `logic generation reply:` log line if it fails).
- **Defect found after the deploy, fixed 2026-11-26:** the menu entry "Settings" sent the browser to `https://dx.ai-vision.srt/login`. The gateway (192.168.100.9) routes every `/admin/*` path to the
  legacy `admin_portal` except three listed frontend pages (`/admin/edge-registry`, `/admin/workers`, `/admin/python-packages`); `/admin/settings` was not listed, so the old portal answered 307 to its own
  login on the retired domain. Missed at deploy time because the 307 seen from `/admin/settings` was not followed. **Rule: every new `frontend-v2` page under `/admin/` needs its own
  `location /admin/<page>` in the gateway, or it is swallowed by `admin_portal`.** Fix, with the operator's go-ahead: backup `~/gateway/nginx/nginx.conf.bak-admin-settings-20261126025627`, two blocks
  inserted (22 added lines, 0 removed) in place (same inode), `nginx -t` ok in the container, `docker compose restart nginx`. Before/after status of 11 URLs on `tianyan.ai`, `ai.dxfa.srt`, `iam`,
  `backend`, `llm`, `peeko`: only `/admin/settings` changed (307 → 200, served by Next.js); `/`, `/admin/workers`, `/admin`, `/api/ai/health` and the others are identical (`iam.dxfa.srt` 504 and
  `backend.dxfa.srt` 404 were already so). **The live `nginx.conf` has drifted from `deploy/nginx.gateway.prod.conf`** (live has the SSO log redaction map and the factory-services routes, which the
  repo copy lacks), so the repo file must not be copied over the live one; the repo copy only gained the same two blocks.
- **Also found:** `https://dx.ai-vision.srt` is a retired alias; ai-service answers 403 to that Origin (not in `BROWSER_ALLOWED_ORIGINS` / `OIDC_FRONTEND_ORIGINS`), so the app there cannot log in. Users must
  use `https://tianyan.ai` (operator's decision; no redirect added).
- **Still to do (operator):** open Settings → Logic generator, set the Base URL (`https://llm.dxfa.srt/v1` works from the container today; `https://ant-queen.digitalx.srt/v1` needs the container to trust
  its certificate, not yet checked), paste the new ant-queen API key and press Test connection. **Not verified on production:** saving a secret and Test connection through the real page and ant-queen, and the
  page rendered in a browser.
- **Known limits:** the CA file, dry-run Python path and the other `LOGIC_*` env stay in the environment; there is no audit browser yet (rows are only in the table); the settings cache is per process
  (one ai-service instance today); a stored value is not re-validated if a definition's rules change later.
- `platform-version.yaml`: platform 0.1.87, frontend 0.1.42, ai_service 0.1.34 (deployed; `released` stays false).

### 2026-11-24 (Event snapshots into a dataset, with scoped pre-annotation) — Deployed (ai-service 0.1.33, ai-worker 1.10.20, frontend 0.1.41)

- **Deployed 17:1x (Edge-local clock) in this order:** ai-worker 1.10.20 on `192.168.100.25` (idle at the time; image built on the host as a code-only layer on
  `ai-worker:1.10.19-gpu-metrics`, `build-1.10.20/`, compose backup `docker-compose.yml.bak-pre-1.10.20`; `WORKER_IMAGE` is passed on the command line, it is not stored in `.env`),
  then ai-service, then frontend `ai-frontend-v2:0.1.41` on `192.168.100.6`. ai-service ran migration 039 (state current, 41 files). Checks after: ai-service `healthy` with
  RestartCount 0 and SSO still enabled; the new route answers 401 without a token through `https://tianyan.ai/api/ai`; frontend container healthy, `/` 200.
- **Incident, ai-service 0.1.32 (about one minute of downtime):** the container crash-looped at startup with `panic: duplicate name: Item ... existing type: eventimport.Item`. huma
  registers response schemas by Go type name and already uses "Item" for the anonymous list elements of the workflow handler. Rolled back to 0.1.31 at once, renamed the types
  (`EventImage`, `SkippedEvent`, `ImportResult`; JSON unchanged), shipped as **0.1.33**, removed the broken 0.1.32 image from the host. Every unit test had passed because the
  collision only happens when all handlers register in one process. Added a regression test (registers the import route, then a route with anonymous list items; it reproduces the
  production panic when the old name is put back) and a pre-deploy smoke boot: the built image against a throwaway Postgres 16 plus a stub object-storage endpoint, then `/health`,
  the route in `/openapi.json`, and 401 without a token. Lesson kept: boot the real image before shipping a new route.
- Still **not exercised**: the whole flow with a real user in the browser, a real object-storage `Copy`, and an auto-label run on the GPU worker (the worker image was only smoke-tested
  with `_scope_images`). Frontend 0.1.41 was built from the working tree, so it also carries other sessions' uncommitted frontend edits, as 0.1.40 did.

- **Why:** the snapshots the Edge attaches to Events were never usable for fine-tuning: evidence is deleted with its Event (`event_evidence` cascades,
  Event retention is 30 days) and no path led from an Event to a dataset.
- **Backend (ai-service 0.1.32):** `POST /v1/projects/{project_key}/datasets/{dataset_id}/images/from-events` with `event_ids` (1–100). Needs project `create`
  permission. New usecase `internal/usecase/eventimport`: the dataset must belong to the project; each Event must belong to the project (another project's Event is
  reported exactly like a missing one); the first `ready` snapshot is copied **inside object storage** (`storage.S3.Copy`, server-side) to `images/<uuid>`; the image row and a
  provenance row are written in one transaction. Re-importing the same Event/evidence is a no-op (`existing`), and the extra copy is deleted. Per-event results: `imported`,
  `existing`, `skipped` with a reason (`invalid_event_id`, `event_not_found`, `no_snapshot`, `copy_failed`, `save_failed`, `lookup_failed`). Migration
  `039_image_event_sources.sql`: provenance in a separate table (event, evidence, event type, deployment, edge key, camera key from the payload when retained, who) with **no
  foreign key to the Event** so it survives the purge; kept out of `images` because the image queries scan `i.*` into a fixed struct.
- **Pre-annotation (reuses the existing Auto-Label `predict` job):** `POST …/jobs` accepts `image_ids` (≤500, each must belong to the job's dataset, predict jobs only) → stored in the job
  payload → `imageIds` in the worker payload → ai-worker `predict.py` keeps only those images (no list = the whole dataset, unchanged). Without this, running Auto-Label on a dataset
  predicts again on every image and duplicates earlier `ai_assist` annotations. **ai-worker 1.10.20 must be deployed for the scoping to take effect**; an older worker ignores
  `imageIds` and predicts on the whole dataset.
- **Frontend (0.1.41):** Event History gets row checkboxes (selection survives paging, cap 500), "Add to dataset", and `AddToDatasetDialog` (pick or create a dataset, optional
  pre-annotation with a model version and confidence, progress, per-reason skip summary). Only images added by that request are pre-annotated, never ones imported earlier.
  Pure logic in `lib/eventImport.ts` (+ tests); `importEventsToDataset` in `lib/eventsApi.ts` splits >100 ids into several requests.
- **Verification:** `go build`, `go vet ./...`, `go test ./...` pass except the two Python dry-run tests that already fail on this Windows machine. New: `eventimport` usecase tests (copy +
  provenance, idempotency, foreign project/dataset, skip reasons, size limits, dedupe, copy/save failure cleanup); worker payload test (shown to fail with the scoping removed); an
  integration test against a real Postgres 16 with all 41 migrations applied (`AI_TEST_DATABASE_DSN`, skipped otherwise): idempotent insert, rollback on a bad provenance row,
  `ListImages` unaffected, provenance removed with the image. ai-worker `test_predict_scope.py` (shown to fail with the filter broken). Frontend: `tsc --noEmit`, eslint on the changed files,
  `npm test` (88 pass) and `npm run build` pass. The one existing test fake of `MediaRepository` (capture usecase) needed the new method.
- **Not verified:** the whole flow in a browser against a running backend (no running stack was used); a real object-storage `Copy` (the S3 call is only exercised through a fake); the
  auto-label run on a GPU worker. Not done: automatic selection of hard examples on the Edge, train/validation split by camera or time, privacy/retention policy for the copied
  images (they contain people and now outlive the 30-day Event retention), a button on the dataset page to see an image's source Event.
- `platform-version.yaml`: platform 0.1.86, frontend 0.1.41, ai_service 0.1.33 (0.1.32 was withdrawn, see above), ai_worker 1.10.20-predict-image-scope.

### 2026-11-24 (Edge 1268F6J: eight-camera live view works; black video root-caused; edge-agent 1.9.53) — In Progress

- **Result:** `/display` on the Edge itself (Firefox on the device) shows all 8 cameras with video and the person overlay boxes.
  Installed on `1268f6j` (192.168.81.230): agent 1.9.53 (`dd80293e…`, `artifacts/edge-agent-linux-arm64-1.9.53`, built from the working tree with
  `-X main.version` and the Edge-update public key) paired with a native `ai-edge-ingest-manager` rebuilt on the device (`b4c62fe2…`, built from the
  tree with the changes below). Installed with `/tmp/tianyan-preview-20261124/install-edge-preview-fix.sh` (self-tests pass, 8 cameras recovered, 30 s stable).
  Rollback: `sudo bash /tmp/tianyan-preview-20261124/install-edge-preview-fix.sh --rollback /var/lib/edge-agent/preview-fix-backups/20261124T162452-729255`.
- **Cause 1 of the black video (fixed by the agent):** the old `/live`/`/display` page opened one SSE connection per camera plus POSTs. A browser allows 6
  connections per origin, so past 4 cameras the WebRTC answers never left the page (cap 4 worked, 6+ sessions logged `stats outbound=none`, none accepted an answer).
  Agent 1.9.53 serves the WebSocket page (`local_live_socket.go`, one socket per page). A control build of HEAD plus only the cap change (cap 10) still failed
  with the old page, which is what separated "agent code" from "page transport". **This supersedes the 'black video introduced after 1.9.47 / pose path'
  conclusions in the two entries below**: the 13:49 bisect was confounded because the 1.9.47 pair ran with cap 4.
- **Cause 2 (fixed in native):** with the WebSocket page the picture was still black. Controlled comparison on the device (Firefox on loopback, 0 packet loss):
  the staged native `b995057e` gave 0 of 8 pictures; the previous native `398b5169` with the same agent gave 3 of 8. Removed from
  `deepstream-runtime/src/runtime/detail/webrtc_preview.ipp`: NACK/RTX (`do-nack`), H.264 payload type 102 (back to 96) and the overlay data channel (the overlay
  uses the signalling path again; the sender already fell back when the channel is null). Kept: the `GWeakRef` signal-closure fix (descriptor leak / SIGSEGV on stop) and
  the nvinfer `interval` option. After the rebuild all 8 cameras render. **Not established:** which of the three removed items alone is responsible (not bisected).
- **Concurrency:** the Edge-local cap is 10 viewers in total, so a second browser (the operator's PC) held 8 and left 2 for the test; several earlier results were
  mixed by that. Always count viewers by `client=` in the journal.
- **Network finding:** the operator PC's Ethernet negotiated 100 Mbps; a UDP burst test Edge→PC across the router (`192.168.81.254`) lost 12% at 16 keyframe-sized bursts per second
  and nothing at 8. The browser reported 20–97% loss on the real streams. Viewing from a 1 Gbps host, or fixing that cable/port, is still to be verified. If it cannot be
  fixed, stagger the per-camera IDR phase and use CBR in the preview encoder (not done).
- **Load and heat (Edge, 8 cameras, `model_v3.pt` detect, MAXN, GPU clock 918 MHz):** GPU 95–99% and Tj 96–98 °C with 8 previews open and also with all previews closed,
  so the load is the Workflow, not preview. The device showed "Hot surface. System throttled". Setting the Model node "Run Inference Every N Frames" = 2 (needs the new
  native; the previous native had no `interval` support, confirmed by searching the binary) gave GPU 80% average, Tj 95.0 °C, 20.6 W; with the corrected Python `main`
  below GPU 81%, Tj 93.3 °C, 19.8 W (30–45 s samples right after each deploy, indicative only; ingest still ~136% CPU). Fan speed could not be read; airflow not checked.
- **Python main:** the deployed `main` read `pose.people` from a detect model and raised `AttributeError` on every event (942 failures in 3 minutes). Replaced by a detect-model
  version that counts persons per zone from frame events (foot point = bottom-centre of the box, ray-cast against the zone polygon from `tools.camera.get_zones`,
  3 stable frame events before a change, one Event per change). Needed because tracking is off (`track:false`), so native emits no `zone_transition` events (objects without a
  track id are skipped in `zone_events.ipp`). Tested with a stub (pose, detect, flicker, unknown camera, zone events) and accepted by `metadataLogicValidationError`;
  after the operator deployed it, `event handling failed` was 0 and two snapshot evidences were uploaded. **Not checked:** that the counts and zone names match reality.
  `tools.camera.in_zone` / `filter_by_zone` use the box centre and return True when `shapely` is missing: inconsistent with the foot rule, not changed.
- **ai-service logic generator (`failed to reach generation service`), code changed, NOT deployed:** the container could not resolve `llm.dxfa.srt` (no `extra_hosts`) and
  would not trust the company root CA for it. `docker-compose.prod.yml` gets `extra_hosts: llm.dxfa.srt:192.168.100.9`; `quicksetup.WithRootCAFile` plus `LOGIC_GENERATOR_CA_FILE`
  (falls back to `OIDC_CA_FILE`) in `cmd/api/main.go`; the handler now logs the real cause. `go build` and `go vet` pass; two Python dry-run tests fail on this Windows machine
  (pre-existing, environment). The compose file on 192.168.100.5 still lacks the `llm.dxfa.srt` line and the image was not rebuilt.
- **`deploy/upgrade-edge-agent-binary.sh`:** `sudo -v` is skipped when passwordless sudo works (it failed over non-interactive ssh).
- **Side effects on the device:** Firefox 160.0.1 (Mozilla official `linux-aarch64` tarball, SHA-256 checked) in `/opt/firefox-160`, link `/usr/local/bin/firefox`; `x11vnc` showed a black
  screen because the `edge` desktop session was locked and not the active VT: `loginctl unlock-session 3` + `activate 3`. Temporary scripts under `/tmp` were removed.
  Local leftover: `.tmp/ff-dl/` (the tarball) could not be deleted by the assistant; remove it by hand.
- **Open:** (1) native changes are uncommitted; (2) confirm the 1 Gbps / burst question from the operator PC; (3) cam04 looped `reconnect: Internal data stream error` once; (4) 10 simultaneous
  views and a soak are unmeasured; (5) thermal: Tj ~93–95 °C is too close to the limit, check fan/airflow, try N=3; (6) deploy the ai-service change above; (7) tests for the removed
  preview features (none existed).
- `platform-version.yaml`: platform 0.1.84, ai_service 0.1.31, edge_agent 1.9.53.

### 2026-11-24 (Edge 1268F6J on 1.9.47: black preview narrowed to the pose path) — In Progress

- Edge reverted to 1.9.47 (agent a5a57640 + native 398b5169): preview shows the picture; the black video was introduced after 1.9.47 (uncommitted native preview work: NACK/RTX, payload type 102, overlay data channel).
- With the pose model, the camera that has a person in view (cam01) went black/stuttered while cam02 was fine; the same cameras on a **detection** model (deployment 6d98d8a7, operator-run test) show no black or freeze. So the remaining defect follows the pose path (keypoint overlay / pose parsing), not the camera, network or browser.
- Load (2 cameras, 6 preview encoders open in every run, `deploy/probe-edge-load.sh`, 60 s): pose 25-38% GPU; detection with nobody in view 5-8% GPU; detection with a person in view 53-56% GPU (5-100% second by second, VIC clock raised); ingest CPU 50% in all of them (33% with one camera). The GPU rise with a person under a detect model with `track:false` is unexplained; next test is the same trace with all preview pages closed.
- That detection workflow's Python `main` reads `pose.people`, so with a detect model it raises AttributeError on every event (~1.5/s), no events or evidence are produced; the detection runs are therefore not a like-for-like workflow comparison.

### 2026-11-24 (Edge 1268F6J: clock stepped; preview shows no picture, cause open) — In Progress

- Operator reported the zone editor and the Edge-local `/live` show no picture ("Could not read a camera frame"). Edge streams fine (NVENC H.264, ~21 fps 1280x720, no loss, RTP timestamps exactly 4500 ticks apart) and the browser decodes it (framesDecoded rising, key frames), but no `<video>` ever leaves readyState 0. The same PC renders a loopback WebRTC test (VP8 and H.264), so the PC and browser are fine. Reproduced on the Edge-local page, in two browsers, and on frontend 0.1.36 and 0.1.39, so it is not the platform or the 11:22-11:35 frontend edits.
- The Edge clock was 455 s ahead of the server and was stepped to the server's time (`date -u -s`, via a narrow sudoers rule the operator added: `/etc/sudoers.d/91-edge-time`). The picture did not come back, so the clock is not the cause. The clock is not persistent: NTP is still unsynchronized and it will drift again.
- Installed the unsigned one-device preview-fix candidate from `docs/edge-preview-fix-2026-11-24.md` on the operator's go-ahead (test Edge, not production): checksums matched, self-tests passed, 1 camera recovered, 30 s stable. Backup/rollback: `/var/lib/edge-agent/preview-fix-backups/20261124T133406-690625`. It did not change the symptom.
- Ruled out with evidence: H.264 stream (Baseline 3.1, normal NAL order), RTP timing per SSRC (4500 ticks, no jumps), packet loss, the PC/browser (loopback WebRTC H.264 at 720p and 1080p renders), Microsoft Edge shows the same, and the Edge clock. Chrome counts frames decoded but no frame reaches the track (MediaStreamTrackProcessor gets none). Live Monitor shows the pose overlay (data channel works) with a black video. Next: a chrome://webrtc-internals dump from the operator's browser.
- **Bisect result:** installed the 1.9.47 pair (agent a5a57640 + native 398b5169, bundle `~/edge-update-1.9.47` on the Edge, installer's own preview check PASS: 22 frames in 5.8 s). The Edge-local `/live` then showed the picture (readyState 4, 1280x720, ~20 fps). So the black video was introduced after 1.9.47 (agent 1.9.48-1.9.52 and/or the native built 2026-11-18 15:18, and the later preview-fix candidate). Previous pair (the preview-fix candidate) is saved in `/var/lib/edge-agent/backups/preview-1.9.47-20261124-134944`.

### 2026-11-24 (workflow editor: removed node left its edge behind) — Deployed (frontend 0.1.39)

- Symptom: after deleting 7 of 8 cameras, saving the draft failed with seven
  `edges: edge source must be a tool node`. Cause (read from code): `useWorkflowEditor.removeNode`
  removes only the node, and `toApiWorkflowDefinition` kept every existing edge, so edges whose
  source node no longer existed went to ai-service, which rejects them (`invalid_source`).
- Fix: `frontend-v2/lib/workflowEditor/definition.ts` drops edges whose source or target is not an
  existing node before serialising. Every remaining tool node still gets its edge to main.
- Verification: new `definition.test.ts` (3 tests) passes; the dangling-edge test was shown to fail
  with the filter disabled and pass with it restored; `npx tsc --noEmit` clean. Not exercised in the
  browser. Built as 0.1.39 (0.1.38 had been deployed by someone else minutes earlier, so the number moved up, not down) and deployed to 192.168.100.6; container healthy. Rolled back to 0.1.36 for a while to test the zone-editor 'no image' report (no change: the Edge streams, the browser never decodes a frame, pli=0), then returned to 0.1.39. That build also carries another session's uncommitted capture-path edits (useCameraFrame/useCameraLivePreview/grabFrame). The zone-editor no-image cause is still open. `platform-version.yaml`: platform 0.1.82, frontend 0.1.39.
- Limitation: the draft already saved in the database is untouched; the next save from a deployed
  0.1.39 drops the stale edges. Removing a node still does not remove its edge in editor state.

### 2026-11-24 (eight-camera local preview: source fixed and Jetson fixture-verified; not installed) — In Progress

- Local `/live` and `/display` use one same-origin WebSocket per page instead of per-camera SSE
  plus POST, preserving legacy endpoints. Frames, not ICE state, drive `live`; startup/stall
  deadlines release/retry sessions. Eight-peer Go/JS transport/lifecycle/auth tests pass,
  including the Go socket tests on the real Linux arm64 device.
- Native WebRTC closure self-reference leaked descriptors. Original binary with eight synthetic
  H.265 cameras completes two rounds then SIGSEGV; idle fds `273,516,724`. Weak references and
  independent offer-promise context fix the cycle/UAF risk. Candidate passes six rounds, 48
  transcodes, idle fds flat at `308` after warm-up and zero transform errors. H.264 shared and
  passthrough, lifetime/pose-parser/fatal/measure self-tests pass. Test receiver cleanup fixed too.
- Go vet/build/module verification pass; full suite retains the existing September fixed-date
  local-event retention failure; all others pass. Race unavailable without CGO/compiler.
- Artifacts and paired rollback installer are staged in `/tmp/tianyan-preview-20261124/`;
  no service binary replacement/restart performed. Installation, real eight-camera browser
  acceptance and soak remain pending. No OSD or inference-cadence change. See
  `docs/edge-preview-fix-2026-11-24.md` for evidence, checksums and the install command.

### 2026-11-24 (Edge `1268f6j` — YOLO26n-pose deployed; first look, read-only) — In Progress

- Deployment `355815df` (v4, model YOLO26n-pose, batch 8, engine built on the device in ~17 min) is `running`, 8 cameras `streaming`, `edge-agent` 1.9.52 up since 08:50 with 0 restarts.
- Sample on the device at ~09:42 (12 s of `tegrastats`): GPU `GR3D_FREQ` 0–99 %, mean about 45 %; junction ~78–79 °C; RAM 7.6/15.7 GB; CPU cores 15–50 %. Earlier notes (yolo26s-pose, every frame, same 8 cameras): GPU 99 %, junction ~98 °C. A 12 s
  sample and a different time of day: indicative only, not a controlled comparison. Right after the start the GPU read 96–99 % and 69 °C.
  **Correction after reading the agent journal (09:44):** six WebRTC preview sessions were open on the Edge at that moment (five sending ≈1.8 Mbps each, RTT 1.5–3.5 ms, packet loss ≈0, one with no outbound
  stats), so the GPU/CPU/temperature numbers above include preview encoding and are NOT an inference-only measurement. The first journal grep was flooded by those per-session stats lines (the keyword `ingest` matches them)
  and `tail -50` kept only 09:44:19–09:44:59, so nothing about the 09:38 ingest restart has been seen yet.
- **Cause of the 09:38:01 ingest restart (agent journal, 09:36:30–09:39:30 on the device): `native process exited: signal: segmentation fault (core dumped) — restarting in 2s`.** Within the same second six
  Edge-local live sessions in `mode=ai` were started (cam01–cam06, `client=192.168.89.222`), each creating a preview transcode (`preview transcode ready (NVENC)`). Immediately before the crash the log shows
  `NVMAP_IOC_GET_FD failed: Bad address`, `NvVicCompose Failed`, `nvvideoconvert … buffer transform failed`, `InitNVENC: Host1x handle open failed`, `failed to lazy pin memory`,
  `gst_poll_write_control: assertion 'set != NULL' failed`. After 2 s the agent relaunched the manager (PID 654528), which re-added the cameras and restarted evidence recording. So **opening many AI-mode live views at
  once crashed the ingest process that owns ALL cameras and the Workflow**; the model change is not involved. This is the first real use of the Edge-local cap raised from 4 to 10 the same morning (the commit message and
  the earlier notes said the effect on load was unmeasured). Likely class of cause (not proven): exhaustion or a race in hardware NVENC/VIC/NVMAP resources when several preview encoders are created concurrently on top
  of the evidence recorders. Not yet reproduced under control; the native code has not been changed. Open: cap back to 4 (agent constant `maxLocalLiveSessions`, and `LIVE_PREVIEW_MAX_SESSIONS_PER_EDGE` /
  `RTSP_CAPTURE_MAX_CONCURRENT` on ai-service), then serialize preview-transcode creation and re-test with N simultaneous starts.
  **Operator decision: the cap cannot be lowered, the Edge must serve up to 10 cameras**, so the load has to be understood and reduced instead.
- **Where the load is (read-only probe of `1268f6j`, 09:50–09:52 device clock, 5 local-live clients connected but NO encoder running):** the ingest process has 8 `V4L2_DecThread` decoders and **no `V4L2_EncThread`**, jtop reports
  `NVENC OFF`, so preview encoding was idle. Even so the GPU was busy 60–99 % (mean ≈ 86 % over a 12 s jtop trace) and the ingest used 73–105 % of one core in a 2-second rhythm. The runtime's own heartbeat figures: 8 cameras at 20 fps (H.265,
  ≈2.4 Mbps each), **one primary pose model at `infer_fps` 20, duty cycle 100 %** (every frame of every camera, 160 inferences/s), 16 zones, engine 9.6 MB (YOLO26n-pose, batch 8). Nothing else on the device is heavy:
  `edge-agent` ≈2 %, the Python Workflow ≈0.2 %, GDM/Xorg/gnome-shell/x11vnc ≈0 % CPU and ≈190 MB GPU memory against 1.1 GB for the ingest, no browser runs on the Jetson, `resources.cpu_percent` 19 %. So the dominant cost is
  inference at full frame rate (plus decode and VIC scaling); preview is not the baseline load but adds its own NVENC/VIC work while viewers are connected (not isolated yet) and is what crashed the process. Linear extrapolation (uncertain):
  10 cameras at full rate ≈ 86 % × 10/8 ≈ 108 % GPU, i.e. over capacity; a batch-10 engine also has to be built (the engine file name carries the camera count, `…batch8.fp16.engine`).
  Caveats: one 12 s trace; my earlier `tegrastats` sample (mean ≈ 45 %) disagreed with jtop (mean ≈ 86 %) on the same machine (point sampling of a bursty load), so treat all GPU percentages here as ±; the manager's restart counter reads 2 since the agent started.
  Candidate levers (none applied): lower inference resolution, DLA offload, serialise preview start-up, and `every_n_frames` (see the next paragraph; it is already installed everywhere, correcting an earlier note here).
- **`every_n_frames` readiness review (2026-11-24, nothing changed, setting not activated).** The whole chain is already live: ai-service validates 1–30 (0.1.26+), the Model node field exists in the frontend (0.1.33+), the Go agent
  maps it to nvinfer `interval` = N−1 (1.9.51/1.9.52) and the installed native runtime writes `interval=`. It has never run on a live deployment (the 2026-11-18 entry says so), and no native build is needed.
  Code review for a **pose primary**: skipped batches carry no tensor meta, `emit_primary_pose_metadata` then sees no people but reports an empty scene only after 1 s without any (`kPrimaryEmptyAfterUs`), and people metadata
  is throttled to 5 per second per camera, so at N=2 (10 inferences/s/camera) Workflow-visible metadata keeps its cadence. For a **detect/tracker** primary the zone state machine counts frames that have the object, so
  `min_track_frames` then means that many inferred frames (entry/exit confirmation takes about N times longer). Overlays: the web `LiveMonitorView` holds a non-empty overlay for 600 ms; the Edge-local `web/live.html` redraws
  on every message with no hold (it draws only `objects` and zones, never pose people), so a detect Workflow would blink there at N>1.
  **Measurement trap:** `infer_fps`/`inferred_total` count every buffer through nvinfer's pad probe (`model_infer_probe`), skipped batches included, and a primary model's `duty_cycle_percent` is hard-coded to 100
  (`reconnect_stats_bus.ipp`), so the heartbeat will keep reading ~20 fps / 100 % after `every_n_frames` is set. Use GPU load and ingest CPU instead (`deploy/probe-edge-load.sh`).
  **Baseline before any change** (`probe-edge-load.sh`, 60 s, 09:58 device clock): deployment v4 YOLO26n-pose batch 8, 8 cameras × 20 fps, 1 web client, 0 encoders: GPU mean **93 %** (35–100; thirds 90/95/93) at **915 of 918 MHz**,
  ingest CPU 87 % of one core, junction 82.4 °C (max 84.2). GPU load is not stationary: three earlier traces on the same quiet-looking Edge read 29 % (12 s), 86 % (12 s) and 92 % (15 s); only ≥60 s traces under identical
  conditions should be compared. The GPU is already near saturation with a model ~3× lighter than the yolo26s-pose of the earlier ~99 % note, which suggests that work other than the network itself (scaling/conversion/decode-side GPU
  work) takes a large share; how much `interval` helps is therefore an open question to be answered by the A/B run.
  **Second baseline, same conditions, 3 minutes later (10:01 device clock): GPU mean 46 %** (0–99; thirds 38/43/57) at 916/918 MHz, ingest CPU 90 %, tj 82.1 °C (max 83.1). So two 60 s traces of the same steady state differ
  by almost 50 points while the ingest CPU stays within 87–90 %: GPU percentage over 60 s is too noisy to judge an effect smaller than ~±25 points. For the A/B use several alternating runs of ≥5 min, and read the
  ingest CPU alongside; cause of the swings not identified (candidates, none checked: a VNC/desktop session using the GPU, bursty scene content, evidence/snapshot work).
  Capacity note (estimate, not measured): 10 cameras need a batch-10 engine (the engine file name carries the camera count; ~17 min build for batch 8) and, at full rate, would exceed this GPU.
- The native `ai-edge-ingest-manager` was restarted on the device at 09:38:03 (new PID, stable for the following 5 min, ~130 % CPU). **Cause unknown** (crash, watchdog or topology change): the journal is not readable by the `edge` user and no core dump exists.
  ~~The installed native binary … does not include the uncommitted `every_n_frames`/`interval` changes.~~ **Wrong, corrected 2026-11-24:** that was inferred from file dates and never checked. A byte search of
  `/usr/local/bin/ai-edge-ingest-manager` on the device (sha256 `1fbca664…`, built 2026-11-18 15:18 as `~/build-1.9.51`, installed 15:27) finds the nvinfer `interval=` config line and the `interval` control member, and also the
  overlay-timing strings (`frame_pts_ns`, "overlay data channel") from the uncommitted preview work, so the installed native runtime already contains both.
- Events: 14 in one minute right after the start, none in the following ~5 min (not assessable: the Workflow may emit only on change). Event `occurred_at` carries the Edge's clock, which runs ~8 min ahead of the servers.
- Open: read the agent journal around 09:38 to classify the ingest restart; longer steady-state measurement; check pose quality in Live AI Monitor; fix the Jetson's clock (NTP).

### 2026-11-24 (investigation — why replaced deployments stay `remove_pending` forever) — root cause found, NOT fixed

- Symptom: after v4 was deployed on Edge `1268f6j`, v2 and v3 of the same Workflow stayed `remove_pending` (the UI still offers Stop). System-wide there are **86** `remove_pending` rows, the oldest from
  2026-08-25, spread over every Edge (mixing-6, edge, edge-8gb-tl5, …) whose agents are online; `removed` has 8 rows, all from one day (2026-09-03). So it is systemic, not today's event.
- **Confirmed defect 1 (server):** `ReportDeploymentProgress` (`ai-service/internal/repository/postgres_workflow.go`) updates `WHERE id = $1 AND status NOT IN ('remove_pending','removed')`. The Edge's
  acknowledgement after it tears a deployment down (`reportIntentionalStop` → status `stopped`) therefore matches no row and is dropped silently, and the handler still answers `{"ok":true}`.
  Reproduced with the real repository code on a throwaway Postgres: a `running` row becomes `stopped`; a `remove_pending` row stays `remove_pending`, no error. Every redeploy that retires an older deployment
  (`CreateDeployment`'s `retired` CTE) therefore leaves that deployment in `remove_pending` for good.
- **Confirmed defect 2 (server):** the same CTE retires every non-removed deployment of the workflow on that Edge, including ones that are already `failed` or `stopped`, turning terminal rows into
  "pending removal" ones that nothing will ever finish (v3 had failed days earlier).
- **Confirmed gap 3 (Edge):** `DeploymentSupervisor.reconcile` stops and reports only deployments it holds in memory (`s.procs`); a retired deployment the agent never started, no longer remembers (after a restart) or
  that had failed is never acknowledged. Nothing in the agent ever reports `removed`.
- **Not established:** why v2 produced no status report at all at the moment it was retired (the ai-service log since 08:59 shows POSTs only for v4); that needs the agent's journal on the Edge (the `edge` user cannot read it).
- **Retraction:** I said earlier that v3's `trtexec … signal: killed` was probably caused by its removal. The evidence contradicts that: v3's `last_error` is stored, and the guard above would have refused to store it
  after the retire, so the failure was recorded before 09:04:02. The cause of that kill is unknown.
- Side finding: the Jetson's clock runs about 8 minutes ahead of the servers (device 09:26 vs database 09:18 at the same moment).
- Proposed fix (not started): (a) server: retire only active statuses, and let `stopped`/`failed` acknowledgements through for `remove_pending` rows (still ignore progress/`running` reports); (b) Edge: acknowledge
  untracked `remove_pending` deployments once; (c) UI: no Stop on `remove_pending`; (d) a reviewed one-off cleanup of the 86 stale rows.

### 2026-11-24 (frontend 0.1.36 — Deploy Status list: Stop buttons no longer spill out of the card) — deployed

- **Deployed 2026-11-24** to 192.168.100.6 (container `ai-frontend-v2`, healthy) after the `81.230` engine build finished, so the swap did not interrupt the operator's view of it.
  Image built locally with the production API base `https://tianyan.ai/api/ai`, shipped with `docker save | gzip | ssh … docker load` (image ids matched), recreated with
  `FRONTEND_IMAGE=…/ai-frontend-v2:0.1.36 docker compose up -d --no-deps frontend-v2`. Verified: `https://tianyan.ai/` and `https://ai.dxfa.srt/` HTTP 200, the served Deploy Status chunk contains the
  new list (`Removed Edge`) and not the old `menu` list class, SSO login chunk still present, `/v1/auth/config` unchanged. Not verified: the Deploy Status tab in a logged-in browser (the built-in
  browser cannot open tianyan.ai). Rollback: `FRONTEND_IMAGE=…/ai-frontend-v2:0.1.35 docker compose up -d --no-deps frontend-v2` in `~/ai-frontend-v2-cd` on 100.6 (the 0.1.35 image remains).

- Bug (operator screenshot of Workflow "Curing Unit#3" → Deploy Status): the deployments list was a daisyUI `menu` whose `li` held a flex `div` with two buttons.
  `menu` expects one link/button per item and does not constrain item width, so every row grew to the widest row's content (385 px in a 288 px card; measured in the
  browser) and the right-aligned Stop buttons landed over the right-hand panel. The widest row was a deployment whose Edge no longer exists in the project's Edge list, which
  the UI printed as a raw UUID (here the Edge removed from the registry earlier the same day).
- Fix: the list moved into `components/projects/workflow/editor/DeploymentList.tsx` and uses daisyUI `list`/`list-row` (first column grows and truncates with a `title`
  tooltip, Stop keeps its own column); a deployment whose Edge is gone now reads `Removed Edge (5907ed78)`. Pure helpers `deploymentEdgeLabel`/`relativeTime` moved to
  `lib/deploymentLabels.ts` with tests. `platform_version` 0.1.80, `frontend` 0.1.36.
- Verified: the real component rendered with the screenshot's data in `tianyan-light` and `tianyan-dark`: every row 286 px inside the 288 px card, all Stop buttons inside the card, the long label
  truncated; `npx tsc --noEmit` clean (after `npm run build`), `npm test` 76 pass (3 new, shown to fail when the helper is broken), eslint clean on the touched files, `npm run build` passes. The reproduction page
  was temporary and removed. Not verified: the live Deploy Status tab with real deployments (needs a login; not deployed), and a true 375 px phone viewport (the test page used fixed-width containers).

### 2026-11-24 (ai-service 0.1.30 — access log no longer records OAuth codes, tickets or tokens; deployed)

- Added `pkg/middleware/log_redact.go` and registered it before the logger in `cmd/api/main.go`. `platform_version` 0.1.79, `ai_service` 0.1.30.
- Verified: build/vet clean, all tests pass except the two known `quicksetup` Python-sandbox tests; redaction tests broken five ways on purpose; live check through the gateway
  (log shows `REDACTED`, 0 lines with the test values); SSO still enabled, limits still 10/10, health 200.
- The nginx gateway (192.168.100.9) was fixed the same day with a redacting log format on the two AI-API server blocks (details and rollback in Phase 1.1); verified live.

### 2026-11-24 (production data — stale Edge `edge-curing-unit3` removed from the registry)

- At the operator's request the Edge `edge-curing-unit3` ("Edge-curing-unit3", agent 1.9.45, not assigned to a project, 9 cameras,
  1 non-active deployment, last heartbeat 2026-11-18) was soft-deleted (`edges.deleted_at` set), the same effect as `DeleteEdge` /
  `DELETE /v1/admin/edges/{edge_key}`, run as one guarded SQL statement (no active deployment) because no admin session was available to
  the assistant. It duplicated the IP of the live Edge `1268f6j`. Cameras, deployments and events were left untouched (soft delete only).
  Undo: `update edges set deleted_at = null where edge_key = 'edge-curing-unit3';` (its Edge token still exists; the device itself was not touched).

### 2026-11-24 (edge-agent 1.9.52 — Edge-local live view cap 4 → 10; built, NOT installed on any device)

- `maxLocalLiveSessions` in `edge-agent/local_live.go` raised from 4 to 10 at the operator's request (companion to the server-side
  caps raised the same day). `platform_version` 0.1.78, `edge_agent` 1.9.52. New test `TestLocalLiveRegistryAllowsExactlyTenViews`
  accepts 10 views and rejects the 11th; it was shown to fail with the cap at 4 and at 11.
- Artifact: `artifacts/edge-agent-linux-arm64-1.9.52` (static ARM64, SHA-256 `c6710c63…dc3fc53`, `.sha256` beside it), rebuilt the same day WITH the Edge-update public key
  (`secrets/edge-agent-signing.pub`, equal to the server's `EDGE_UPDATE_PUBLIC_KEY`) so the device keeps accepting signed updates; install is manual (see `deploy/README.md`, Manual Edge Agent deployment).
- **First install attempt on the Edge `1268f6j` (192.168.81.230), 2026-11-24: ROLLED BACK, device is back on 1.9.51.** The operator ran
  `deploy/upgrade-edge-agent-binary.sh`; it printed "did not come up within 60 s: rolling back" and restored the previous binary. Cause: the
  script's health check used `curl -f http://127.0.0.1:9090/api/status`, but that route sits behind `requireWebAuth` (`edge-agent/server.go`),
  so it returns 401 and could never pass (the README had the same wrong example). The 1.9.52 agent itself did run during that window: the server saw
  `app_version 1.9.52`, `online`, 8 cameras `connected`. An earlier note here that it was "installed" was wrong; it was inferred from server data
  before the script's output was seen. Fix: the script now accepts HTTP 200/401/403 as "web server up", requires the unit active and the main PID
  unchanged for 15 s, and prints `sudo journalctl` on failure (the `edge` user cannot read the journal); the helper was exercised against a local server
  answering 401/200/403/500 and a closed port. README example corrected.
- **Second attempt, same day: ROLLED BACK again, cause not yet known.** The operator's output showed the new agent running (preview sessions
  active) but the script's check never passed within 60 s, and the "watching 15 s" line was never printed, so the first wait loop timed out
  (it was not a crash loop). The web-server code is not at fault: a local build of the same source starts the server at once and answers 401 without
  a login and 200 with it. The remaining suspects are device-specific (for example `curl` missing on the Jetson, or an unexpected answer such as
  503 from `requireWebAuth`), and the check had never been run against the healthy 1.9.51 agent. The script now (1) runs the health check against the
  already-running agent first and stops without changing anything if it cannot pass, (2) falls back to a bash TCP request when curl is absent,
  and (3) prints diagnostics (unit state, curl presence, HTTP code, listening sockets, filtered journal via sudo) before rolling back. Both HTTP paths
  were exercised against a local server.
- **Third attempt, same day: INSTALLED on `1268f6j`.** The operator's output showed the pre-check passing on 1.9.51 (local API HTTP 401), the install, and
  `== up (pid 648880); watching 15 s for a crash loop`, then (pasted afterwards) `== edge-agent is up and stable (local status API answered HTTP 401)`,
  `NRestarts=0`, `ActiveEnterTimestamp=2026-11-24 08:50:27 +07`. From the server side the Edge reported
  `app_version 1.9.52`, `online`, a fresh heartbeat and all 8 cameras `connected`, and kept doing so for 8 checks over about 80 s, well past the
  script's own 15 s watch (a rollback would have shown 1.9.51 within seconds, as in the two earlier attempts). **Root cause of the first
  two failed checks, confirmed over SSH the same day: `curl` is not installed on the Jetson** (`command -v curl` → missing; the installer script already
  says "curl is not installed on a fresh JetPack image", `install-jetson-edge-remote.sh:269`). Both earlier checks ran `curl`, so they failed against
  a healthy agent; the third run passed because the script's bash TCP fallback needs no curl. The 1.9.52 binary itself was never at fault. Lesson kept in the
  script: run the health check against the current, healthy agent before changing anything. Previous binary kept on the device as
  `edge-agent.previous.<timestamp>` (three copies, all the 1.9.51 build, sha256 `4f6082ba…`).
  Post-install look over SSH (read-only, key login as `edge`, no sudo): `edge-agent` active, `NRestarts=0`, MainPID unchanged, installed binary sha256
  `c6710c63…` = the 1.9.52 build, port 9090 listening, load average ~1.3, RAM 6.1/15.7 GB, temperatures 58–62 °C, GPU 0%, native `ai-edge-ingest-manager`
  stable (started 08:58:28, same PID across a 25 s sample), no core dumps. The `edge` user cannot read the journal (not in group `adm`).
  Not verified: 10 simultaneous local live views on this Jetson (load, frame rate), and the `interval` option (the native runtime on the device is
  unchanged). Other Edges still run their older agents.
- Verified: `go vet`, the local-live tests, and the ARM64 cross-build. Not verified: running on a Jetson, or whether one Edge sustains 10
  simultaneous local views. `go test ./...` has one failure, `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk`
  (`local_events_test.go:57`), which also fails on a clean checkout of HEAD, so it is pre-existing and was not touched.

### 2026-11-24 (production config — live-preview and capture concurrency caps raised from 4 to 10)

- On 192.168.100.5 `~/.env` now sets `LIVE_PREVIEW_MAX_SESSIONS_PER_EDGE=10` and `RTSP_CAPTURE_MAX_CONCURRENT=10`
  (backup `~/.env.bak-pre-limit-10`); ai-service 0.1.29 was recreated, the container reports both values, health 200. No code change.
- These caps limit simultaneous viewers/captures, not how many cameras an Edge connects (no such cap exists in the code).
  Not changed: the Edge-local live-view cap `maxLocalLiveSessions = 4` in `edge-agent/local_live.go` (a compile-time constant that
  needs an Edge Agent build and manual device install). Not exercised: actually opening 10 sessions; the effect on Edge load is unmeasured.

### 2026-11-18 (deploy — ai-service 0.1.29 and frontend 0.1.35 with SSO built in but OFF; Phase 1.1 slice 4 In Progress)

- Applied migration 038 to production; deployed ai-service 0.1.29 (192.168.100.5) and frontend-v2 0.1.35 (192.168.100.6) by
  `docker save | ssh … docker load`; added the company CA and `sso.digitalx.srt` host entry for the ai-service container.
  SSO is disabled until the Keycloak client `ai-platform` exists and its secret is in the host `.env`.
- Verified with curl/health/log checks on the hosts and through the gateway; not verified in a browser against `tianyan.ai`.

### 2026-11-18 (ai-service 0.1.29 / frontend 0.1.35 — SSO slice 3: login page, auth config, `AUTH_PASSWORD_LOGIN`; Phase 1.1 In Progress)

- Added `GET /v1/auth/config`, `AUTH_PASSWORD_LOGIN=all|admins` (403 for non-admin passwords in `admins` mode), and the
  frontend "Sign in with SSO" flow (`lib/ssoFragment.ts`, `lib/ssoApi.ts`, `useAuthConfig`, `useSsoLogin`, `PasswordLoginForm`,
  `LoginForm`). `platform_version` 0.1.77, `ai_service` 0.1.29, `frontend` 0.1.35.
- Verified by Go and frontend tests with guards broken on purpose, a production build, and a browser run against a mock of
  the auth endpoints. Not run against the real Keycloak or ai-service; not deployed; compose files still do not pass `OIDC_*`.

### 2026-11-18 (ai-service 0.1.28 — SSO slice 2: OIDC client and `/v1/auth/sso/*` endpoints; Phase 1.1 In Progress)

- Added `pkg/oidcclient`, `usecase/auth/sso.go`, `handler/http/sso_handler.go`, the `/v1/auth/sso/` JWT exemption, wiring behind
  `OIDC_ENABLED`, and the `OIDC_*` block in `.env.example`. `platform_version` 0.1.76, `ai_service` 0.1.28. New dependencies
  go-oidc v3.14.1, x/oauth2 v0.30.0 (go-jose v4.0.5 transitively); `go` directive unchanged at 1.24.1.
- Verified by unit, fake-IdP and end-to-end tests with every guard broken on purpose (details in Phase 1.1). Not run against
  the real Keycloak; compose files do not pass `OIDC_*`; `quicksetup` Python tests fail on this machine (environment).

### 2026-11-18 (ai-service 0.1.27 — SSO slice 1: ADR 011, migration 038, OIDC config; Phase 1.1 In Progress)

- Added ADR 011, `users.sso_subject` (migration 038), `SSOConfig`/`loadSSOConfig`, and repository
  `GetUserBySSOSubject`/`BindSSOSubject`. `platform_version` 0.1.75, `ai_service` 0.1.27.
- Verified: build/vet clean; auth, config and repository tests pass, DB test against a disposable PostgreSQL 16 with both
  invariants broken on purpose first. `quicksetup` Python dry-run tests fail on this machine (environment, unrelated).
- Limitations: no endpoint uses the config yet; migration not applied to the real database; not deployed.

### 2026-11-18 (planning — SSO via Keycloak realm `srt`, Phase 1.1, Planned)

- Added the design, slices, verification bar, and open items for OIDC SSO (§6 Phase 1.1). Platform keeps
  issuing its own JWTs; users bind by `employee_id` (or `srt.adUsername`), no auto-provisioning, password
  login retained as fallback.
- Evidence: read-only inspection of Keycloak 26.8.1 and realm `srt` OIDC discovery. No code, config, or
  Keycloak change made; realm contents not inspected.

### 2026-11-02 (edge-agent 1.9.40 — self-update, agent side; Phase 9.6 In Progress)

- Agent-side self-update: verified staged install (SHA-256 + Ed25519, fail closed without a key), downgrade
  refusal, pending record, exit-75 restart, 2-minute verification clear, and `edge-agent-update-guard.sh`
  (ExecStartPre) that restores the previous binary after 3 unverified starts. Unit file and installer updated.
- Build: `artifacts/edge-agent-linux-arm64-1.9.40` (+ `.sha256`) built **without** `updatePublicKey`, so it
  cannot self-update until a key is provisioned. `platform_version` 0.1.62, `edge_agent` 1.9.40 (`ai_service` unchanged 0.1.20).
- Limitations: no backend side, no signing key, no preview/deployment safety gate, not run on a device; see Phase 9.6.

### 2026-11-02 (planning — Edge Agent self-update, Phase 9.6, Planned)

- Added the design, security rules, open decisions, plan of work, and acceptance criteria for Edge Agent
  self-update (Phase 9.6). No code changed for this item; status `Planned`. The open decisions (signing scheme,
  artifact storage, trigger, update window, rollback threshold) must be answered before the ADR is written.

### 2026-11-02 (edge-agent 1.9.39 / ai-service 0.1.20 — hardware identity in the heartbeat; In Progress)

- **Edge Agent** reports static hardware (`model`, `module`, `mac`, `ram`, `gpu`) in the heartbeat as an
  optional `hardware` object (`edge-agent/hardware_info.go`, read once from `/proc/device-tree`, `/proc/meminfo`,
  `/sys/class/net/e*`). A host without these files omits the field; the heartbeat is unaffected.
- **AI Service** accepts it as `HeartbeatPayload.Hardware`, trims and cuts every value to 128 runes (the body is
  untrusted), and stores it under `hardware` in `edges.last_heartbeat_meta`. No migration. The Edge IP is already
  recorded server-side as `last_heartbeat_ip`, so the Agent does not send it. An old agent without the field, or a
  new agent against an old backend, keeps working (the heartbeat decoder does not reject unknown fields).
- Deploy order: `ai-service` first, then the Edge Agent (per `rolling_compatibility`).
- **Deployed 2026-11-02:** `ai-service:1.10.33-edge-hardware` on `192.168.100.5` (was `1.10.32-migrate-fix`; image
  built from the whole working tree at the user's choice, so the then-uncommitted quicksetup / Image Measure
  validation changes shipped with it). `/health` 200 on the host and through `https://tianyan.ai/api/ai/health`.
  No migration. Rollback: `~/.env.bak-1.10.32-migrate-fix` then `docker compose -f docker-compose.prod.yml up -d --no-deps ai-service`.
  The Edge Agent 1.9.39 is built but not installed on any device yet.
- Verified: `go build`, `go vet` pass in both modules; new tests pass (fake `/proc`+`/sys` tree, 8 GB rounding,
  missing-files host, MAC selection; usecase stores hardware, truncates oversized values, accepts a heartbeat
  with no hardware). The truncation test was made to fail on purpose once (limit raised) and failed as expected.
  `go test ./...` in `ai-service` passes; in `edge-agent` only the existing
  `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk` fails, also on unchanged code.
- **Remaining (why this stays In Progress):** `asset_no` is set by a person, not read from the device, so it is not
  sent yet — it needs a backend column plus an admin edit endpoint and UI (or a value written by the installer at
  registration). No `frontend-v2` change yet, so the hardware is stored but not displayed. Not deployed; the new
  binary (`artifacts/edge-agent-linux-arm64-1.9.39`) has not run on a device. `deploy/edge-inventory.db` (local
  SQLite) is unchanged and still the installer's record until the backend becomes the source of truth.

### 2026-11-02 (edge-agent 1.9.38 — default gateway URL is `tianyan.ai`)

- `fixedServerURL` in `edge-agent/config.go` and `edge-agent/.env.example` now point at
  `https://tianyan.ai/api/ai` instead of `https://ai.dxfa.srt/api/ai`. Same gateway
  (`192.168.100.9`, unchanged); the gateway cert SAN (`deploy/cert/tianyan.ai.ext`) and the Edge hosts
  entries (`deploy/cert/dxfa-hosts.sh`) already cover `tianyan.ai`.
- Verified: `go build`, `go vet` pass. `go test` has one failure,
  `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk`, which also fails on the unchanged code
  (pre-existing, unrelated).
- Limitations: not deployed or run on a device. Already-installed Edges keep the old URL until the
  new binary is installed, and an Edge whose `/var/lib/edge-agent/config.json` already stores
  `server_url` is likely to keep the old value after upgrading (the file is loaded over the env
  default; `server.go:154` rewrites it only on a local-UI save) — not verified on a device.
  `frontend-v2/lib/aiAuth.ts`
  default and `ai-service/.env.example` still use `ai.dxfa.srt` names and were not changed.

### 2026-10-22 (edge-agent 1.9.37 — empty-scene event also after a restart)

- The empty-scene event (1.9.36) only fired after something had been detected, so after an Agent
  restart on an already-empty scene the IoT value stayed latched. The native ingest now sends the
  empty event once per source after 1 s with no detections even if nothing was seen since start.
- Built and self-tested on `mixing-6`; the end-to-end check (IoT returns to 0) is still pending
  the user's confirmation, so the 1.9.36 entry below stays In Progress.

### 2026-10-22 (edge-agent 1.9.36 — empty-scene event; In Progress)

- **Native ingest now emits one "nothing detected" event.** `emit_primary_metadata`
  (`deepstream-runtime/.../inference_pose.ipp`) dropped every frame with no primary detections, so
  Workflow `main(event)` never ran when a scene emptied and a value mirrored to the IoT gateway
  (`BB_006.167.D5553` on `mixing-6`) stayed latched at its last value (2). After 1 s with no
  detections it now sends a single event with `objects: []` per source, then stays quiet until
  something is detected again.
- **Not yet verified:** C++ not built or run (needs the Jetson toolchain), no test deployed. The
  native binary on `mixing-6` (`ai-edge-ingest-manager`, 2026-09-15) predates the working-tree Image
  Measure changes in the same files, so a rebuild ships those too. Remaining: build on a Jetson,
  confirm the IoT value returns to 0 on an empty scene, then deploy.

### 2026-09-09 (branding — reverted to TIANYAN)

- **User reverted the product name from "SRT Vision Intelligence Platform (S-VIP)" back to
  "TIANYAN Industrial Vision & Edge AI Platform."** The S-VIP rename had landed the same day in
  commit `e7387ba` (`feat: integrate managed edge vision runtime`), which also added `AGENTS.md`,
  `ARCHITECTURE.md`, `PROJECT_STATUS.md`, and `ROADMAP.md` — those new docs were kept, only the
  brand-name text was reverted. This was a text-level revert (`S-VIP`/`SRT Vision Intelligence
  Platform` → `TIANYAN`/`TIANYAN Industrial Vision & Edge AI Platform`), not a `git revert` of that
  commit, since it bundled real feature and documentation content along with the naming.
  **Files touched:** `README.md`, `AGENTS.md`, `ARCHITECTURE.md`, `CLAUDE.md`,
  `docs/SESSION_HANDOFF.md`, `PROJECT_STATUS.md`, `frontend/app/layout.tsx`, `frontend/views/
  LoginView.tsx`, `frontend/components/Login/HardwareShowcase.tsx`, `frontend/app/index/about/
  page.tsx`, `frontend/app/index/ai-initiative/ProjectMembersTab.tsx`, `frontend/app/index/
  training-ai/page.tsx`, and the `frontend-v2` files from the entry directly below (including
  renaming the daisyUI theme identifiers `svip-dark`/`svip-light` to `tianyan-dark`/`tianyan-light`
  for consistency). `plan.md` itself was never renamed (its title was "TIANYAN..." throughout).
  **Verification:** repo-wide case-insensitive grep for `svip`/`s-vip` returns nothing outside
  `.next/` build cache; `frontend` and `frontend-v2` both typecheck clean after the edit.

### 2026-09-09 (frontend — new Phase 14, `frontend-v2` scaffolded)

- **Decision: replace MUI/Emotion with Tailwind CSS 4 + daisyUI, in a new `frontend-v2/` app rather
  than an in-place migration.** User request, following the 2026-08-26 UX/UI evaluation
  (`UX_UI_EVALUATION.md`) and the 2026-09-09 QC audit (`docs/qc-audit-2026-09-09.md`, `HARD-*`
  findings on scattered hard-coded styling). An in-place migration was scoped first
  (Tailwind/daisyUI wired into the existing `frontend/`, one page — Login — planned as the proof of
  concept) but the user redirected mid-session to a separate app before any page was converted;
  the in-place changes (`app/globals.css`, `app/layout.tsx`, `app/providers.tsx`, `package.json`)
  were reverted with `git checkout` and `frontend/` is untouched by this entry.
  **Why:** zero regression risk to the production UI during a rebuild this large (86 components,
  75 importing MUI) — `frontend` keeps serving production unchanged until `frontend-v2` reaches
  parity and is cut over.
  **What shipped:** `frontend-v2/` scaffolded via `create-next-app` (Next.js 16.3.4, React 19.2.8,
  TypeScript, App Router, ESLint, Turbopack) + `daisyui@5.7.32`, `lucide-react`, `zustand`;
  `tianyan-dark`/`tianyan-light` daisyUI theme tokens (machine-vision cyan primary, amber-only warning/
  accent, tight 0.25–0.5rem radii) in `app/globals.css`; Manrope + JetBrains Mono via
  `next/font/google` in `app/layout.tsx`; a proof-of-concept home page exercising daisyUI
  components on the theme.
  **Verification:** `npx tsc --noEmit` clean (run after `npm run build`, which generates the typed
  route globals Next.js 16 needs — running `tsc` before any build fails on `LayoutProps` for this
  reason alone, not a real defect); `npm run build` succeeds and statically renders `/`.
  **Left:** see Phase 14 for the full list — no auth client, no routing guard, no feature pages,
  no component library beyond raw daisyUI classes, no `frontend-v2/CLAUDE.md` yet, no cutover plan.

### 2026-09-08 (edge — GigE/MVS ingest surface alignment)

- **Directly-attached GigE (MVS raw) camera at a non-16-aligned crop crashed the whole
  DeepStream pipeline; fixed by padding the pushed frame to a 16-aligned surface.**
  `edge-agent/deepstream-runtime/src/ingest_manager.cpp` `grab_and_push` (the MVS worker's
  frame feed shared by the browser preview and the shared NVMM ingest) now rounds the grabbed
  BGR frame up to the next multiple of 16 in width and height, filling the added right/bottom
  margin with black and advertising the padded size on the appsrc caps. Real pixels stay 1:1 at
  the top-left so detection coordinates still land on the operator's crop.
  **Why:** on `sizemark-no03` (192.168.98.246, project `size-mark-detection`) a camera cropped to
  2124x844 (both multiples of 4, neither of 16) made `NvBufSurfTransform` in nvstreammux/nvinfer
  fail with `gst_nvinfer_process_full_frame ... error: Buffer conversion failed`, immediately
  followed by a TensorRT `cudaErrorIllegalAddress` (700) that aborted `ai-edge-ingest-manager`;
  edge-agent restarted it every ~2 min (454 GPU-assert log lines in the first 5 minutes after a
  reboot). The RTSP/IP-camera path is unaffected — `nvv4l2decoder` always emits 16-aligned
  surfaces, and the fix is confined to the MVS feed (`build_mvs_ingest_source` /
  `build_inference_chain` / the shared `nvstreammux` are untouched). Live AI Monitor showed raw
  video but no boxes because the WebRTC preview path is CPU-only and never reached nvinfer.
  **Verification:** code change only; **not yet built or deployed** — needs a Jetson cross-build
  of `ai-edge-ingest-manager` (`cmake --build`) and binary swap on 192.168.98.246, then confirm
  `GR3D_FREQ > 0`, `event spool` filling, and boxes back in Live AI Monitor. If it still fails,
  capture `GST_DEBUG=nvbufsurftransform:5,nvvideoconvert:4` for one crash cycle. Version bump:
  `edge_agent` 1.0.4→1.0.5, `edge-agent/main.go` const 1.9.17→1.9.18, `platform_version`
  0.1.12→0.1.13.

### 2026-09-08

- **Non-admin route access aligned with the navigation registry (frontend).** `app/providers.tsx`
  `canAccessRoute` no longer hard-codes an About-only allow-list for non-system-admin users; it now
  derives the allowed routes from `pageRouterSafety` (`router/index.tsx`) — every nav item whose
  `access` is not `"system_admin"` is reachable, matched by exact path or `path + "/"` prefix (query
  strings stripped) so sub-routes like `/index/ai-initiative/[key]` pass. Fixes visible menu items
  (Project, Release Management, System Architecture) bouncing non-admins straight to
  `/index/about`, and drops the stale `/index/document` vs `/index/docs` mismatch. `Factory
  Mapping` (`/index/training-ai`) had its `access: "system_admin"` removed so the labeling flow is
  reachable by all authenticated users; backend endpoint authorization is unchanged. Verification:
  `npx tsc --noEmit` clean, `npm run build` green (21 routes). Version bump: `platform_version`
  0.1.4→0.1.12, `frontend` 0.1.1→0.1.2, `frontend/package.json` 0.1.1→0.1.2. **Deploy:** Gitea
  Actions CI is disabled, so deployed by hand. `registry.dxfa.srt` push fails with 503 on blob
  HEAD (nginx `registry-tls` in front of the registry; request never reaches either container per
  `docker logs`; root cause unresolved — tracked separately), so the image was moved with
  `docker save | ssh jmadmin@192.168.100.6 docker load` and rolled out manually mirroring
  `~/ai-frontend-cd/frontend-deploy.sh` (record previous image, swap `.env` `FRONTEND_IMAGE`,
  `docker compose -p ai-frontend-cd up -d --no-deps frontend`, health-gate, auto-rollback).
  Production frontend image is tagged on the `1.11.x-<feature>` scheme, not `0.1.x`; deployed as
  `ai-frontend:1.11.2-route-access`, previous `1.11.1-model-contract`. Container healthy;
  `https://ai.dxfa.srt/` and `/index/ai-initiative` return 200 through the gateway.

### 2026-08-04

- **Single-ingest v2 Phase 1 (Edge camera pipeline manager) — code-complete, unit-verified;
  on-device verification pending.** Per the migration plan in `pland.md`, the Edge Agent gains a
  new native binary `ai-edge-ingest-manager` (`edge-agent/deepstream-runtime/src/ingest_manager.cpp`,
  new CMake target, GStreamer + json-glib only — no DeepStream/CUDA dependency until Phase 2): one
  process per Edge owns every upstream RTSP session with per-camera source bins
  (`rtspsrc` TCP-only → depay → parse → tee), bounded jitter buffering via `rtspsrc latency`,
  per-source reconnect with exponential backoff (1s→60s cap, reset after 30s healthy streaming),
  10s stalled-stream detection, and dynamic add/remove that never touches unrelated source bins.
  Control is NDJSON on stdin (`add_camera`/`remove_camera`/`shutdown`) so RTSP URIs never reach
  argv, manifests, or disk; status is NDJSON on stdout (per-camera state/codec/FPS/kbps/
  reconnects/last-frame age), and every log/status line passes URI redaction. The Go side
  (`edge-agent/ingest_manager.go`) supervises the process behind `SINGLE_INGEST_V2` (launch,
  restart with backoff, full desired-set replay after relaunch), resolves the deduplicated camera
  set from the Phase 0 `singleIngestCoordinator` topology (max latency across branches sharing a
  camera; unbound camera keys surfaced as `unbound`, never fatal), and folds per-camera ingest
  stats into `RuntimeState`/`RuntimeHealth` heartbeat (`ingest_manager_up`, `ingest_manager_restarts`,
  `ingest_cameras`). New env knob `INGEST_MANAGER_BINARY` (default
  `/usr/local/bin/ai-edge-ingest-manager`). Verification: Edge Agent `go build`/`go vet`/
  `go test ./...` green, including new tests for binding resolution + max-latency, diff/no-op
  semantics, control-op shape (removes before adds; no URI on remove), status parsing, URI
  scrubbing, secret-free status serialization, and two fake-process supervision tests proving a
  shared camera is NOT removed while another deployment still references it. **On-device
  verification (same day, Jetson JetPack 5.1.2 / GStreamer 1.16.3):** compiled with zero warnings,
  installed to `/usr/local/bin/ai-edge-ingest-manager`; live socket-count test with two real H.264
  cameras proved the single-session invariant — 2 cameras = 2 upstream RTSP connections, duplicate
  add of a shared camera leaves the count unchanged, removing one camera drops only its own
  connection while the other streams on (25 fps, ~4 Mbps), and no RTSP URI appeared anywhere in
  output. **Live bug found and fixed:** host-level `/etc/environment` proxy settings silently broke
  every rtspsrc connect (GIO GSocketClient honors proxy env; camera subnet missing from `no_proxy`;
  v1 was immune only because systemd strips those vars) — the Go supervisor now launches the ingest
  child with proxy variables stripped and the native binary unsets them defensively at startup.
  **Limitations:** the full exit-criterion form (preview + two deployed Workflows) awaits Phase 2
  branches and Phase 5 preview; `-race` unavailable on the Windows dev host (no gcc). v1
  per-deployment runtime is unchanged and deployments still run through it (shadow mode) until
  Phase 2 attaches inference branches to the ingest tee.

- **Single-ingest v2 Phase 2 groundwork (DS-agnostic half) delivered and live-verified; target
  platform decided: JetPack 6.2 + DeepStream 7.1.** Native `ingest_manager.cpp`: camera tee (and
  its monitor leg) moved from the source bin to persistent pipeline level, so RTSP
  reconnects/rebinds replace only the upstream bin and attached consumers survive; new
  `add_branch`/`remove_branch` control ops attach per-deployment stub legs (leaky queue→fakesink —
  the DS 7.1 `nvstreammux→nvinfer→nvtracker` chain drops in behind the same contract) with
  per-branch backpressure isolation. Go: branch reconcile from the Phase 0 topology (cameras
  ordered before branches; diff by deployment + camera set), branch status in heartbeat
  (`ingest_branches`). Live-verified on the JP5 dev Jetson: two branches on one camera add zero
  upstream connections; branch removal and camera rebind leave siblings untouched; no URI leaks;
  Go build/vet/test green. **Platform note:** the new ASUS PE1100N Orin NX 16G runs L4T **35.6.2**
  (JetPack 5 line — not JetPack 6.2 despite the "6.2") with no DeepStream; it must be flashed with
  ASUS's JetPack 6.2 BSP before the DS-specific half of Phase 2 can proceed. DeepStream 7.1
  installers staged in `edge-agent/sdk/`.

### 2026-08-03

- **DeepStream production path foundation added and locally verified for the Traffic Stop
  multi-camera Workflow.** The Workflow contract now carries an explicit execution backend: new
  frontend definitions default to `deepstream`, while definitions without the field remain
  `python` for backward compatibility. AI Service publish validation accepts multiple camera nodes
  but requires a zone on each camera, exactly one shared model with tracking enabled, and exactly
  one event node; DeepStream definitions skip Python package resolution. Edge Agent now selects the
  backend explicitly, downloads ONNX rather than PyTorch for DeepStream, compiles a non-secret
  multi-source manifest, and has a fingerprinted atomic TensorRT FP16 engine cache that rebuilds
  when the ONNX or runtime/input/batch specification changes. The launch-preparation layer now
  builds the engine with batch size equal to the workflow's camera count, writes its manifest
  atomically, and keeps per-source RTSP URLs in child-process environment only. The deployment
  supervisor now executes that path end to end (without creating a Python environment), launches
  the configured native binary, and applies the existing status/restart/memory-limit lifecycle.
  Native stdout is a strict NDJSON detection-event channel: Edge Agent validates and enriches each
  item into the platform Event envelope, assigns its UUID, and atomically writes it to the existing
  durable offline/retry spool; the native runtime therefore receives neither API tokens nor backend
  credentials. Verification: AI Service
  `go test ./...`, `go vet ./...`, and `go build ./...`; Edge Agent test/vet/build; frontend
  typecheck and workflow-definition tests all pass. **Not yet production-complete or deployed:**
  direct WebRTC signaling and live two-camera verification remain. A native C++ DeepStream 6.3
  runtime and YOLOv8 output parser now exist under `edge-agent/deepstream-runtime`: per-camera
  NVMM decode feeds one `nvstreammux` batch, then `nvinfer`, NvDCF `nvtracker`, and a metadata probe
  implementing normalized bottom-center point-in-polygon with outside-to-inside state keyed by
  `(source_id, track_id, zone_id)`. Native compilation is not locally verified because this Windows
  development host has neither CMake/C++ nor DeepStream headers; it must be compiled on the target.
  The target Jetson is compatible (JetPack 5.1.2/TensorRT 8.5.2) but DeepStream 6.3 itself is not
  installed yet.

- **DeepStream control/data-plane foundation deployed to the real Traffic Stop environment.** The
  target Jetson now runs DeepStream 6.3 on JetPack 5.1.2, the native multi-camera runtime and YOLO
  parser were compiled on-device and installed under `/usr/local`, and Edge Agent v1.1.0 is active
  with the immutable runtime fingerprint configured through a systemd drop-in. Live checks confirm
  both `cam1` and `cam2` reachable, successful post-upgrade heartbeat, zero Edge warnings, and an
  empty/healthy event spool. AI Service `0.1.3` and Frontend `0.1.9` are deployed with restart count
  zero/healthy gateway responses; the frontend now exposes an explicit Workflow Runtime selector so
  legacy Python drafts can be migrated deliberately while new drafts default to DeepStream. Native
  build/link/smoke checks passed on the Jetson (including parser export and clean stdout event
  channel). **Remaining live proof:** select DeepStream on the Traffic Stop draft, bind its camera
  nodes/zones and an ONNX-backed model, publish/deploy, then observe TensorRT engine generation and
  real outside-to-inside vehicle events. Direct WebRTC streaming remains a later increment.

- **Workflow deployment UX collapsed into a two-step Review & Deploy flow and released.** Frontend
  `0.1.11` now validates the current editor definition, saves a dirty draft, publishes only when the
  current definition differs from the latest immutable version, and pins the dialog to that latest
  version automatically; the user only selects the Edge/camera bindings and confirms Deploy. This
  also fixes the publish contract regression where frontend omitted required `definition_json`.
  AI Service `0.1.4` makes repeated deployment of the same `(Edge, Workflow version)` idempotent by
  updating bindings and bumping the desired revision instead of surfacing a database uniqueness
  error as HTTP 500. Verification: frontend typecheck/scoped lint/definition tests and production
  build pass; AI Service test/vet/build pass; both immutable images deployed healthy.

- **Fixed: testing a model on the Model Testing tab was writing detections into the dataset as
  real annotations.** Root cause: there is a single `predict` job type shared between the genuine
  "Auto-Label Dataset" feature (`DatasetsTab.tsx`/`LabelingTab.tsx`) and the Model Testing tab's
  "Test" button (`test_model.tsx`) — `ai-worker`'s `predict.py` unconditionally posted every
  detection to media-service's real annotation store regardless of which caller triggered it. Added
  a `save_annotations` flag threaded through the whole chain: `CreateJobInput` (handler) →
  `CreateJobParams` (usecase) → job `Payload` JSON → `buildJobPayload`'s `saveAnnotations` (worker
  payload) → `predict_job`'s branch (`worker/jobs/predict.py`) — defaults to `false` at every layer
  (Go zero-value, Python `payload.get(..., False)`), so a job created without the field, or an older
  job from before this field existed, is safe by default. When `false`, `predict.py` returns
  detections in the job's own `result` JSON instead of persisting them;
  `listJobAnnotations` (`model_handler.go`) now checks the job's stored `save_annotations` and reads
  from `job.Result` instead of querying media-service for that case, so the Testing tab's result
  view is unaffected. Only `DatasetsTab.tsx`/`LabelingTab.tsx` now explicitly pass
  `save_annotations: true`; `test_model.tsx` passes `false` (equivalent to omitting it).
  Verification: `ai-service` `go build`/`go vet`/`go test ./...` clean; `predict.py` syntax-checked;
  frontend `tsc`/`eslint` clean on the three changed files. **Not live-tested against a real worker
  run this session** — no training/predict job was actually executed end-to-end to confirm the
  Testing tab's result view still renders correctly from `job.Result` instead of the annotations
  table; worth a real click-through before considering this fully closed.

- **Traffic Stop vehicle-zone-entry Workflow runtime implemented and locally verified; live rollout
  waiting for the target Edge to become reachable.** Preserved the agreed cardinality: one Edge may
  run many Workflows/processes, while each camera-bearing Workflow is bound to one Edge; deploying
  it to a different Edge now fails at the API boundary and again at the Edge boundary. Edge Agent
  resolves `camera_key` to the RTSP URL from its own local config immediately before launch, so
  camera credentials never need to be persisted in Workflow JSON or returned by ai-service;
  missing/wrong-Edge cameras fail deployment. `tools.camera.capture` is now fail-closed and keeps a
  real OpenCV stream instead of returning synthetic frames. Added `zone_entries()` using normalized
  bottom-center geometry plus YOLO `track_id` state: car outside→inside emits once, remaining inside
  emits nothing, and exit→re-entry emits again. The deterministic frontend generator emits one
  `traffic` payload per returned entry rather than one event per video frame; the tool registry and
  notebook expose the new function. Verification: Edge Go test/vet/build, all 22 Python tool tests,
  AI Service test/vet/build, frontend node tests/typecheck/lint/build all pass (lint has 33 existing
  warnings, zero errors). Gateway `GET /api/ai/health` returned 200. **Not deployed:** the known
  Jetson endpoint `192.168.55.1:9090` timed out, so provider-first rollout was intentionally stopped
  before backend/frontend deployment rather than leaving an incompatible old Edge runtime live.

- **AI Worker production baseline hardened and verified locally.** Environment values now fail fast
  on invalid URLs/types/ranges; TLS verifies by default with private-CA bundle support; transient
  HTTP retries include 429/500 and numeric `Retry-After`; registration survives temporary control
  plane outages; per-thread sessions remove concurrent `requests.Session` sharing; polling uses real
  remaining capacity. Fixed two job-lifecycle defects found during audit: backend cancellation could
  never signal an already-created event, and an immediately-completing job could remain stuck in
  `_inflight`. Dataset downloads now use TLS, size limits, partial files and atomic promotion.
  Container/Compose now use a digest-pinned Ultralytics base, pinned added dependencies, UID 10001,
  `no-new-privileges`, init/stop grace, named volumes and explicit immutable `WORKER_IMAGE`; removed
  production Watchtower/Docker-socket access. Verification: 11 unit tests, `compileall`, Compose
  config, Dockerfile build check, full image build and an in-container non-root writable-volume
  smoke test passed. Known gaps: no real GPU job/e2e or multi-worker soak in this session; terminal
  status delivery still relies on HTTP retries plus server-side stale-job reclamation, not a durable
  local outbox.

- **Real Jetson `work-test-1`/`traffic-stop` deployment reached `running` and delivered a real
  event end to end**, closing out the multi-session dependency-chain debugging (torch/torchvision
  wheels, index-URL/cert/pip-version issues, ~15 missing transitive Python packages, the
  case-sensitive package-name lookup workaround) with two new root causes found and fixed live on
  the device this session:
  - **`python_tools` (the `tools.*` library every Workflow's `main.py` imports) was never shipped
    to bare-binary/non-Docker Edge installs.** The Dockerfile bakes it in via `COPY` +
    `ENV PYTHONPATH=/app/python_tools`; a systemd-run `edge-agent` binary had no equivalent. Fixed
    by embedding `python_tools/__init__.py` and `tools.py` into the Go binary
    (`edge-agent/python_tools_embed.go`, new file, `go:embed`), extracting them to
    `<runtime_dir>/python_tools` at startup (`main.go`), and setting `PYTHONPATH` when launching
    each deployment's process (`deployment_supervisor.go`'s `launchAndSupervise`, via a new
    package-level `gPythonToolsDir`). Deployed as binary v1.0.4.
  - **NVIDIA's Jetson torch build needs `libopenblas.so.0`, absent on this air-gapped device and
    unreachable via `apt`** (its sources.list candidates were stale cached metadata, not real
    connectivity — confirmed via a direct `curl` to `ports.ubuntu.com` returning nothing). Fixed by
    sourcing the matching `libopenblas0-pthread`/`libopenblas-base` `.deb` packages (arm64,
    matching the device's Ubuntu 20.04/focal-updates) from `ports.ubuntu.com` on a machine with real
    internet, transferring them over, and `dpkg -i` installing directly — the same
    fetch-externally/transfer-in pattern used throughout for Python wheels, extended to system
    packages.
  - Also raised the default 1024MB per-deployment memory limit to 4096MB via
    `DEPLOYMENT_MEMORY_LIMIT_MB` in the device's systemd unit — real torch+ultralytics inference
    peaks around 2.5GB, well over the default.
  - Verification: `edge-agent` `go build`/`go vet`/`go test ./...` clean before each binary
    deploy; live confirmation is the strongest evidence here — `curl localhost:9090/api/status`
    showed `status: "running"`, and a real `traffic.detection` event
    (`event_id: 47a7abfa-...`) was confirmed present in `ai-service` via
    `GET /v1/projects/traffic-stop/events`, with `deployment_id`/`workflow_version_id`/`edge_id`
    all matching. The deployment's process then exited normally (backend status settled to
    `stopped`, no crash log) — consistent with `work-test-1` being a bounded single-run test
    workflow rather than a continuously-looping one; not yet confirmed with the workflow's author.
  - **Known remaining gap, still unfixed in source**: the package-registry's case-sensitive
    package-name lookup (`Pillow` vs pip's lowercase-normalized `/simple/pillow/` request) was
    only worked around with a duplicate lowercase registry entry this session, not fixed in the Go
    backend.

- **Workflow node editor redesigned from a fixed 4-step wizard into an always-visible,
  open-ended "sidebar-in-body" layout; "Generate Code" and a new "Deploy Status" tab split out as
  siblings; UI copy renamed "Workflow" → "Automation".** Driven by direct product feedback that the
  Quick Setup stepper (shipped 2026-07-31) was too rigid and could not scale to the many
  additional optional integration node types being planned (PLC, HTTP GET, others beyond the fixed
  camera/model/event three).
  - `QuickSetupForm.tsx` deleted; replaced by `components/workflow/nodeeditor/NodeSetupPanel.tsx`
    — sections are derived from whatever tool nodes actually exist (not a hardcoded 3-key
    constant), so any node type works via the existing generic tool-registry fallback
    (`getToolDefinition()`'s `GenericToolProperties` + schema-driven `validate()`, unchanged). Each
    section is an accordion showing a green checkmark once its own `validate()` passes; nothing is
    mandatory — confirmed `ai-service`'s `validateWorkflowGraph` has no camera/model/event
    existence requirement, so this needed no backend change. New "Add Node" menu (lists all
    `tools`) plus a per-section remove button — deleting a Quick-Setup node had no prior affordance.
    Camera/model/event are still auto-seeded on first open, purely as convenience.
  - `components/workflow/notebook/GenerateCodeTab.tsx` (new) + `hooks/useWorkflowNotebook.ts`
    (new) — the ~300-line Python Notebook panel and the "Extra logic"/Generate Code button (former
    step 4) extracted out of `WorkflowTab.tsx` into their own tab and hook; `blocks` stays owned by
    `WorkflowTab.tsx` (feeds save/publish) and is passed into the hook, not owned by it.
    `generateQuickSetupCode`'s deterministic fallback template (`definition.ts`) now takes actual
    camera/model/event node keys instead of assuming the old fixed `camera-1`/`model-1`/
    `event-output-1` constants, since nodes are no longer fixed-keyed.
  - `components/workflow/deployment/DeploymentStatusView.tsx` (new) — the live per-deployment
    status view extracted out of `WorkflowDeployDialog.tsx` (previously private/inline) so it can
    be reused by both the one-shot deploy dialog (unchanged behavior) and the new
    `components/workflow/deployment/DeployStatusTab.tsx` (new) — a persistent tab listing this
    Workflow's deployments (client-side filtered from the project-wide `listDeployments` by this
    workflow's known version IDs, no backend change), auto-selecting the most recent
    still-converging one, driving the shared live-status view via the existing
    `deploymentStatusStream.ts` WebSocket (unchanged, already shipped 2026-07-31).
  - Copy rename scope: page tab label, the automation list/create-dialog strings, validation/error
    alert text, the Packages dialog heading, and (found via a post-pass grep sweep, not in the
    original list) the Deploy dialog's own "Deploy Workflow"/"Workflow version"/"Publish this
    workflow..." strings — UI text only; `Workflow`/`WorkflowVersion`/`WorkflowDeployment`/
    `workflow_key` identifiers and API fields untouched throughout.
  - Verification: `tsc --noEmit`, `eslint` (0 errors, only pre-existing unrelated warnings), and
    `npm run build` all clean. **Not yet manually smoke-tested in a running browser this
    session** — no dev server was launched to click through Add Node, per-section validation
    indicators, the Generate Code tab, or the Deploy Status tab's deployment list against a real
    backend. This is the main open verification gap for this feature.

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

### 2026-07-29
- Planned (not implemented) the end-to-end Edge-camera Live Preview handoff in §7.1: authenticated
  browser/Edge contracts, in-memory HTTPS JPEG relay, persistent FFmpeg lifecycle, security and
  resource limits, frontend cleanup behavior, deployment order, compatibility, and acceptance
  tests. Snapshot/dataset capture remains the existing full-resolution path.
- Hardened Add Media capture creation so it accepts both the canonical `{data:{id}}` response and a
  gateway-unwrapped `{id}` response, and never polls `/capture-requests/undefined`; a missing ID is
  now surfaced as the actual create-response error. Frontend typecheck passes.
- Fixed Add Media's Edge-camera selector retaining a stale camera UUID after backend duplicate-camera
  cleanup. The selector now preserves the current value only while that ID still exists in the
  refreshed active-camera list, otherwise it selects the first active camera. Verified frontend
  typecheck passes; live capture route was also verified present through the deployed OpenAPI.
- **Duplicate heartbeat-camera remediation:** Edge and capture camera selectors now defensively
  collapse duplicate `(edge_id, camera_key)` records, and migration `022` soft-deletes older active
  duplicates before adding a partial unique index that enforces the stable camera identity.
  AI Service build/vet/tests and diff checks pass; frontend typecheck has only its two documented
  pre-existing failures.
- **Project Edge camera status UI:** Edge cards now load safe per-project Edge details and show
  camera count plus enabled/disabled and live camera status chips. The list degrades gracefully to
  "Camera status unavailable" while an older backend without the GET Edge-detail route is still
  deployed. TypeScript reports only the two documented pre-existing errors.
- **Frontend Edge-camera capture integration:** replaced the Dataset dialog's dead direct-RTSP
  proxy flow with registered Edge/Camera selection, asynchronous snapshot preview and
  `dataset_capture` requests, one-second terminal-status polling, backend error display, and
  Dataset refresh after a successful Edge upload. TypeScript reports only the two documented
  pre-existing errors (`useMarkerStatus` and Release chart formatter), with no errors in the new
  capture flow.
- **Edge camera-settings save fix:** `Save Settings` now commits a camera still present in the
  new-camera key/URL fields instead of silently persisting only previously added rows; existing
  camera edits update the in-memory model on input, and incomplete or duplicate camera keys block
  save with an explicit message. Verified with `go test ./...`, `go vet ./...`, `go build ./...`,
  and `git diff --check` in `edge-agent`.
- **RTSP camera capture into a Dataset (backend, AI Service + Edge Agent).** User supplied a spec
  assuming `ai-service` dials RTSP directly (backend-side FFmpeg + SSRF/CIDR allowlist). Investigation
  found `ai-service` has no reachable path to a Camera or Edge device (edge-initiated only, no stored
  address, likely NAT) and `edge-agent` already had local FFmpeg capture code
  (`server.go:handleCaptureImage`) reachable only from the Edge's own LAN. Rebuilt the feature as
  **edge-initiated, async request + poll** instead: a new `capture_requests` table/domain/repository/
  usecase (`internal/usecase/capture`) plus `internal/handler/http/capture_handler.go` exposes
  browser-facing `POST /v1/projects/{project_key}/cameras/{camera_id}/capture-requests` (202, kind
  `snapshot`|`dataset_capture`), `GET .../capture-requests/{id}` (poll for result — presigned image
  URL for snapshots, created `Image` metadata for dataset captures), and
  `POST /v1/projects/{project_key}/cameras/{camera_id}/test` (thin snapshot wrapper). A new
  edge-facing long-poll pair (`GET /v1/edge/capture-requests`, ~18s server-side block via
  `internal/hub/capture_hub.go` + a DB fallback ticker; `POST .../result`) lets a specific Edge claim
  and fulfill one job without waiting for the 30s heartbeat. `edge-agent` gained `capture_poll.go`
  (`RunCapturePoll`, mirrors `RunHeartbeat`'s shape) and a shared `CaptureFrame` helper
  (`camera.go`, extracted from `handleCaptureImage`, used by both the local `:9090` capture route and
  the new remote path); dataset captures are uploaded via the **existing**
  `POST /v1/edge/datasets/{datasetId}/images/upload` endpoint and only the resulting `image_id` is
  reported back, so `mediauc.UploadImage` remains the single path for "how an image enters a dataset."
  No RTSP URL or credential ever crosses `ai-service` ↔ browser; Edge keeps its own local RTSP config.
  `main.go` gained a cancellable root context (`signal.NotifyContext`) — new for this codebase, wired
  only into the new poll loop, not retrofitted onto `RunHeartbeat`/`RunEventDispatcher`.
- **Deviations from the pasted spec** (see full plan file for detail): async 202+poll instead of a
  synchronous call; no backend FFmpeg/SSRF/CIDR allowlist (moot — ai-service never touches RTSP); no
  new app-wide HTTP error-code envelope (failure reasons live in `capture_requests.error_code`,
  surfaced only inside the polled response, not as a generic contract change); authorization uses the
  existing owner/member + `IsAdmin` model (`ProjectActionRead` for preview, `ProjectActionCreate` for
  dataset capture), not the owner/editor/viewer roles the spec assumed.
- **Verification:** `go build`/`go vet`/`go test ./...` green on both `ai-service` and `edge-agent`
  (11 new table-driven usecase tests covering dataset/project mismatch, kind/dataset-id validation,
  disabled camera, long-poll immediate-claim and timeout, wrong-edge/wrong-dataset result rejection,
  lazy timeout-on-read); migration `021_capture_requests.sql` applied cleanly against a fresh Postgres
  16 container seeded with migrations 001–020 (FKs, checks, and both indexes confirmed via `\d`).
- **Known limitations / next steps:** `CaptureHub` wake signal is single-instance-correct only (a
  request created on one `ai-service` replica won't wake a poller blocked on another — mitigated by a
  ~1.5s DB-poll fallback, so correctness never depends on it, only latency does); no active TTL sweep
  for orphaned `capture-previews/*` S3 objects (expiry is checked lazily on browser read); no
  server-side `RTSP_CAPTURE_MAX_CONCURRENT` enforcement (relies on one in-flight request per edge via
  `SKIP LOCKED` + the edge's single-threaded poll loop); edge-agent's local unauthenticated `:9090`
  capture route was left as-is alongside the new remote path — flagged as a follow-up security review
  item, not changed here; full local-stack end-to-end exercise (live Edge long-poll → capture →
  browser poll to `succeeded`) was not run in this session, only build/vet/test/migration-apply were
  verified; the frontend `AddMediaDialog` rewrite onto this API (pasted spec §13) is not started.
- **Deploy note (same day):** shipped the 2026-07-29 edge-initiated capture feature to production
  (`192.168.89.10`) — applied `021_capture_requests.sql` to the `192.168.89.11` DB, then hit a
  container crash loop on first deploy (`panic: duplicate name: DataStruct` — huma's OpenAPI schema
  registry collided an anonymous `Body.Data` struct in the new handler with an existing one in
  `workflow_handler.go`; fixed by naming the type explicitly, `captureAcceptedDTO`). Verified clean
  startup against the full local Docker stack before redeploying; confirmed healthy on prod with all
  4 capture routes present in `/openapi.yaml`.

- **Backend-direct RTSP capture (no Edge) — second capture path — SUPERSEDED same day, see the entry
  below.** The `DirectCamera`-registration design described in this entry was built and verified, but
  the user clarified immediately after that they wanted no pre-registration step at all (paste an
  RTSP URL directly on the Dataset page, every time) — the opposite of what "registration" implies.
  Left here per `rule.md` (never silently delete decisions); the actual shipped shape is the
  "Backend-direct RTSP capture, final shape" entry further below.
- User confirmed the `ai-service`
  host can, for some cameras, reach the RTSP network/port directly, and asked for this as an
  additional opt-in path alongside the edge-initiated one above (not a replacement). Added:
  - `direct_cameras` table (migration `022_direct_cameras.sql`) — Project-scoped cameras
    (`camera_key`, `name`, `rtsp_url_template`, `enabled`, soft-delete), separate from the
    Edge-owned `cameras` table so heartbeat auto-upsert stays untouched and "does this camera need
    SSRF defense" stays a structural distinction.
  - `capture_requests` altered (migration `023_capture_requests_direct.sql`) — `edge_id`/`camera_id`
    now nullable, new `camera_source` (`edge`|`direct`) + `direct_camera_id` (FK to
    `direct_cameras`), with a CHECK enforcing exactly one source's columns are populated. Caught and
    fixed a bug in the first draft of this migration during local testing: `camera_id` still had its
    FK to `cameras(id)`, which would have rejected any `direct_camera_id` value reused there.
  - `internal/rtspsafe` (new package): SSRF allowlist (`RTSP_ALLOWED_CIDRS`/`RTSP_ALLOWED_PORTS`,
    empty-CIDR-means-disabled by default, loopback/link-local always rejected regardless of
    allowlist, re-resolved on every capture not cached) + an `ai-service`-local FFmpeg capture
    helper mirroring `edge-agent/camera.go`'s. Also absorbed `hasPlaintextRTSPCredentials` out of
    `workflow_handler.go` into `rtspsafe.HasPlaintextCredentials` so both the Workflow Camera-tool
    draft validator and `DirectCamera` registration share one implementation.
  - `internal/usecase/capture`: `CreateDirect` (mirrors `Create`'s validation) inserts a `pending`
    row then immediately fulfills it in a detached background goroutine (`context.WithoutCancel`)
    bounded by a `RTSP_CAPTURE_MAX_CONCURRENT`-sized semaphore — no Edge to poll, so nothing to wait
    for. `${VAR}` credentials resolve from `ai-service`'s own process environment at capture time
    only (no new secret vault — Phase 10 is still not built). Shares the snapshot-storing body
    (`storeSnapshot`) with the existing edge-authenticated HTTP result path.
  - `internal/usecase/directcamera` (new, thin CRUD) + `internal/handler/http`:
    `POST/GET /v1/projects/{project_key}/direct-cameras`,
    `DELETE .../direct-cameras/{id}` (all `ProjectActionAdmin` except list, which is
    `ProjectActionRead` — registering direct-reach cameras is treated as more sensitive than an
    Edge camera auto-discovered via heartbeat). `POST .../cameras/{camera_id}/capture-requests` now
    tries an Edge camera first, falls back to a `DirectCamera` lookup — same public route/response
    shape for both, so the browser never needs to know which path serves a given camera.
  - `Dockerfile`: added `apk add --no-cache ffmpeg` to the final `alpine` stage (previously absent).
  - New env vars (`cmd/api/main.go`, same inline `getEnv` pattern): `RTSP_ALLOWED_CIDRS` (default
    `""`, i.e. direct capture disabled until explicitly configured), `RTSP_ALLOWED_PORTS` (default
    `554,8554`), `RTSP_CAPTURE_MAX_CONCURRENT` (default `4`), `RTSP_FFMPEG_TIMEOUT_SECONDS`
    (default `10`).
  - **Verification:** `go build`/`go vet`/`go test ./...` green (17 capture-usecase tests + 12 new
    `rtspsafe` tests: CIDR allow/deny, loopback/link-local rejected even if allowlisted, scheme/port
    allowlist, plaintext-credential detection, and an async test proving a validated direct request
    completes in the background and fails closed with `network_not_allowed` under the default empty
    allowlist rather than hanging or touching a real network). Migrations 001–023 applied cleanly in
    sequence against a fresh Postgres 16 container. Rebuilt the Docker image and ran the full local
    compose stack: clean startup (no huma schema panic), `ffmpeg` present in the image, all
    direct-camera + capture-request routes present in `/openapi.yaml`.
  - **Known limitations:** DNS-rebinding is only partially mitigated — `rtspsafe.CheckURL`
    re-resolves on every capture, but `ffmpeg` performs its own separate resolution when it actually
    connects, so a hostname that changes IP between the check and the connect isn't fully pinned;
    full protection would require connecting to the pre-validated IP directly. **Not deployed to
    production** — per the plan, `RTSP_ALLOWED_CIDRS`/`RTSP_ALLOWED_PORTS` need explicit operator
    review for the real network before this path is enabled anywhere; production still runs only
    the edge-initiated path from the entry above.
- **Backend-direct RTSP capture, final shape (supersedes the `DirectCamera` entry above).** Reworked
  to accept a raw `rtsp_url` directly in the capture request body every time — no registration, no
  admin-managed camera list, no `${VAR}`/env-secret resolution. Removed: `direct_cameras` table
  (migration `022_direct_cameras.sql` deleted before ever reaching prod), `domain.DirectCamera`,
  `internal/repository/postgres_direct_camera.go`, `internal/usecase/directcamera`, and the
  direct-camera CRUD routes/DTOs in `capture_handler.go`. `capture_requests.direct_camera_id` was
  dropped from the design — migration `022_capture_requests_direct.sql` (renumbered after the delete)
  now only makes `edge_id`/`camera_id` nullable and adds `camera_source`, with a CHECK requiring both
  edge columns for `camera_source='edge'` rows and neither for `'direct'` rows. Caught and fixed the
  same class of bug again during this rework: the first draft still tried to persist a
  `direct_camera_id`, which no longer has a table to reference.
  - New endpoint `POST /v1/projects/{project_key}/rtsp-captures` — body `{rtsp_url, kind,
    dataset_id?}`, same 202+poll contract as the Edge-relayed endpoint
    (`GET .../capture-requests/{id}` is shared, source-agnostic). Authorization is
    `ProjectActionRead`/`ProjectActionCreate` (same as the Edge path), not admin-only — any
    authorized dataset user can paste a URL and capture. `rtsp_url` is validated for scheme
    (`rtsp://`/`rtsps://`) and never persisted to `capture_requests` (may embed credentials; lives
    only in the request's stack and the detached `fulfillDirect` goroutine's closure).
    `internal/usecase/capture.CreateDirect` signature changed from `(camera *domain.DirectCamera,
    ...)` to `(rtspURL string, ...)` accordingly; `EnableDirectCapture` dropped its now-unused
    `directRepo` parameter.
  - `internal/rtspsafe.CheckURL`/SSRF allowlist (`RTSP_ALLOWED_CIDRS`/`RTSP_ALLOWED_PORTS`,
    disabled-by-default) is unchanged and still the only thing standing between this endpoint and
    arbitrary internal network access — this is the control that matters now that any authorized
    user, not just an admin, can trigger a direct capture.
  - **Also fixed:** a real 405 the frontend hit while integrating — `GET
    /v1/projects/{project_key}/edges/{edge_key}` didn't exist (only `DELETE` and
    `POST .../rotate-token` were registered on that path; the only "edge + cameras" read was
    `GET /v1/admin/edges`, admin-only and system-wide). Added a project-scoped, non-admin `get-edge`
    operation returning the edge plus a redacted camera list (new `EdgeCameraDTO`: id, edge_id,
    camera_key, name, enabled, status — deliberately omits `rtsp_url`) so the frontend can resolve a
    `camera_id` to pass to the Edge-relayed capture endpoint without needing admin access.
  - **Verification:** `go build`/`go vet`/`go test ./...` green (capture-usecase tests updated:
    dropped the disabled-camera test that no longer applies with no registered camera concept, added
    `TestCreateDirect_RejectsInvalidURL` for empty/non-rtsp/malformed URLs; `rtspsafe` tests
    unchanged). Migrations 001–022 (renumbered) applied cleanly against a fresh Postgres 16 container
    — confirmed no `direct_cameras` table and no `direct_camera_id` column exist. Rebuilt the Docker
    image and ran the full local compose stack twice (once for the capture rework, once after adding
    `get-edge`): clean startup both times, no huma schema-collision panic — the new
    `EdgeWithCamerasDTO` was deliberately given an explicit name up front rather than left as an
    inline anonymous struct, having already been bitten by that exact collision class once this
    session. `rtsp-captures`, `get-capture-request`, and `get-edge` all confirmed present in
    `/openapi.yaml`; `EdgeCameraDTO` schema confirmed to omit `rtsp_url`.
  - **Known limitations (carried over):** same DNS-rebinding caveat as before (`CheckURL` re-resolves
    per capture, but `ffmpeg` does its own separate resolution when connecting — not fully pinned).
- **Deployed to production (same day, superseding the "not deployed" note above).** Applied
  `022_capture_requests_direct.sql` to `192.168.89.11`, built/pushed the image, redeployed
  `192.168.89.10` — clean startup, no crash. `RTSP_ALLOWED_CIDRS`/`RTSP_ALLOWED_PORTS` left at their
  disabled-by-default values; user deferred giving a real CIDR pending confirming the camera
  subnet, so `/rtsp-captures` is live in prod but refuses every request with `network_not_allowed`
  until that's configured — no code change needed to enable it later, just the env var + restart.
  - **Found and fixed a real pre-existing production gap while monitoring post-deploy traffic:**
    `GET /v1/projects/{project_key}/edges/{edge_key}` (the new `get-edge` endpoint, hit live by the
    frontend) returned 500. Root cause: **migrations `019_camera_soft_delete.sql` and
    `020_workflow_events.sql` had never been applied to the production database**, despite
    `plan.md` recording both as shipped on 2026-07-28 — `cameras.deleted_at` didn't exist, so every
    query filtering on it (including the pre-existing `GetCamera`/`ListCameras` used by the
    edge-relayed capture flow, not just the new endpoint) would have failed the moment it was ever
    exercised; `workflow_events` didn't exist at all, so the whole Event pipeline was non-functional
    in prod regardless of any code being "shipped." Applied both migrations (additive,
    `IF NOT EXISTS`-guarded) directly to `192.168.89.11`; confirmed the column and table now exist.
    **Follow-up worth doing:** audit whether any other "Recently Shipped" migration between the ones
    verified here was similarly never applied — this was only caught because live traffic hit an
    untested code path.
- **Camera de-duplication (same day).** User reported the fleet UI showing 207 `cam1`-family rows
  for what should be 2 distinct cameras — root cause: `(edge_id, camera_key)` was never enforced
  unique, so repeated/racing heartbeats each inserted a new row instead of updating the existing one.
  Fixed in a new migration (originally authored as `022_unique_edge_camera_key.sql`, **renumbered to
  `023`** here since `022` was already claimed by `022_capture_requests_direct.sql` above and already
  applied to prod — always check the existing `migrations/` directory for the next free number before
  naming a new one): keeps the newest row per `(edge_id, camera_key)` by `updated_at`/`created_at`,
  soft-deletes the rest, then adds `cameras_edge_camera_key_active_uq` (partial unique index on
  `deleted_at IS NULL`) so it can't recur. No backend Go code changed alongside it (the dedup fix was
  purely additive SQL; frontend-side dedup/selector fixes were out of this repo's scope). Applied to
  `192.168.89.11`: `UPDATE 205` (207 → 2 active rows, matching the reported count exactly), unique
  index created; verified `cam1`/`cam2` each show exactly 1 active row post-migration. No
  redeploy needed — DB-only fix, `ai-service` binary unchanged.
- **Full migration audit (same day, follow-up from the 019/020 gap above).** Dumped every table,
  column, and index actually present on `192.168.89.11` and diffed it against every `CREATE
  TABLE`/`ALTER TABLE ADD COLUMN`/`CREATE INDEX` statement across all 24 migration files (001–023).
  Found **4 more real gaps**, all silently missing since whenever they were authored, all additive
  and safe to apply cold:
  - `projects.reject_reason` column — entirely missing (`004_reject_reason.sql` never ran).
  - `idx_edges_device_type` index — missing (`002_edge_device_type.sql`'s `ADD COLUMN` had
    apparently been applied via a different, undocumented path — the column existed — but its
    accompanying index never ran).
  - `idx_projects_department` index — same pattern: `projects.department` existed, the index from
    `003_project_department_rbac.sql` didn't.
  - `idx_workflows_one_active_per_project` — a **unique** partial index from
    `006_workflows_single_per_project.sql` meant to prevent the Process-Flow-diagram
    `GetOrCreate` race from ever producing duplicate active workflows per project. Checked for
    existing violations before applying (`SELECT project_id, count(*) ... GROUP BY ... HAVING
    count(*) > 1` on non-archived workflows) — zero found, so this applied cleanly with no dedup
    step needed (unlike the camera case above).
  All 4 applied directly to `192.168.89.11` (`IF NOT EXISTS`/`ADD COLUMN IF NOT EXISTS` guards, so
  the two "column already existed" ones no-opped on the column and only added the missing index).
  Re-ran the full table/column/index diff after: **zero real gaps remain** — the only entries the
  diff still flags (`idx_workflows_project_id`, `idx_workflows_status`,
  `idx_workflow_versions_workflow_id`) are from `001_init.sql`'s original `workflows`/
  `workflow_versions` definitions, which `015_python_workflow.sql` superseded with a different
  table shape and equivalent indexes under new names (`idx_workflows_project`,
  `idx_workflow_versions_workflow`, both confirmed present) — false positives, not a gap.
  **Root cause note:** the pattern across all 6 gaps found today (019, 020, 004, 002's index, 003's
  index, 006) is that this database's real migration history diverged from the `migrations/`
  directory at some point — likely someone applied equivalent hand-written SQL directly instead of
  running the numbered files verbatim (the duplicate `002_*`/`003_*` filenames and `003_fix_schema.sql`
  reading like a manual patch are consistent with that). No further action identified beyond what's
  fixed here; if new drift is suspected in the future, repeat this dump-and-diff rather than assuming
  `plan.md`'s "Recently Shipped" notes reflect production reality.
- **Fixed a 500 on malformed capture-request IDs (same day).** User reported
  `GET .../capture-requests/undefined` (the frontend sending the literal string `"undefined"`, not a
  real ID — a frontend bug on its own, out of this repo's scope, but the backend's reaction to it was
  the real defect) returning 500. Root cause: `id` is a raw path param passed straight into a
  `uuid`-typed `WHERE id=$1` clause; Postgres rejects a non-UUID string with error `22P02`
  (`invalid_text_representation`), a different error than `sql.ErrNoRows`, so `handleNotFound` let it
  through as a real error → generic 500 instead of 404. Fixed at two layers: (1)
  `internal/repository/helpers.go`'s `handleNotFound` now also treats Postgres `22P02` as "not
  found" — a systemic fix covering every repo method that filters by a UUID column (`GetCameraByID`,
  `GetDatasetByID`, `GetImageByID`, capture's `GetByID`, etc.), not just this one endpoint; (2)
  `capture.UseCase.GetForBrowser` additionally validates the ID with `uuid.Parse` before ever
  querying, short-circuiting to `ErrNotFound` (belt-and-suspenders, avoids a wasted DB round-trip for
  a value that's obviously not a UUID). Added `TestGetForBrowser_RejectsMalformedID` (covers
  `"undefined"`, `"null"`, `""`, `"not-a-uuid"`) as a regression guard. Rebuilt, redeployed to
  `192.168.89.10`; `go build`/`go vet`/`go test ./...` green throughout.
- **Edge-camera Live Preview (§7.1) — AI Service + Edge Agent implemented (same day).** User wrote
  the full implementation handoff directly into §7.1 (API contracts, transport choice, file list, env
  vars, deploy order) and asked for it to be executed. Scoped to AI Service + Edge Agent only per
  explicit confirmation — the Frontend section of §7.1 is not started (a `EdgeCameraCapture.tsx`
  refactor was already in progress in a separate, unrelated working-tree change at the time, so
  frontend work was deliberately left alone rather than risking a collision).
  - **Design decision (not explicit in the handoff, resolved here):** `LiveSession`/`LiveFrame` live
    entirely in a new `internal/hub/live_preview_hub.go` — no Postgres table at all, unlike
    `capture_requests`. The handoff's own wording ("AI Service retains only the latest frame in
    memory", "a backend restart ends sessions") made this the only sound reading, but it's a
    deliberate deviation from every prior feature in this workspace (`capture_requests`,
    `direct_cameras` before it was removed) which were all Postgres-backed — flagging in case that
    assumption was wrong.
  - `internal/domain/live_preview.go`: `LiveSession` (status pending/active/failed/stopped/expired,
    idle + hard expiry deadlines) and `LiveFrame`, shared vocabulary between hub/usecase/handler.
  - `internal/hub/live_preview_hub.go`: session map + latest-frame buffer + two independent
    long-poll notification directions (Edge-work via `SubscribeEdge`/`ClaimNextForEdge`, browser-frame
    via `SubscribeFrame`/`PushFrame`), one-active-session-per-camera and per-Edge concurrency caps,
    and a `Sweep`/`RunSweeper` TTL reaper — mirrors `CaptureHub`'s wake-signal pattern but is the sole
    data store (CaptureHub is a pure signal backed by Postgres).
  - `internal/usecase/livepreview`: `Create`/`GetForBrowser`/`GetFrame` (long-poll on sequence
    number)/`Stop` (idempotent)/`LongPollForEdge`/`SetEdgeState`/`PushFrame`, all against a small local
    `hub` interface (same testability pattern as `internal/usecase/capture`).
  - `internal/handler/http/live_preview_handler.go`: huma routes for
    create/get/stop (`POST|GET|DELETE /v1/projects/{project_key}/live-sessions...`); a raw-chi route
    for `GET .../live-sessions/{id}/frame?after={sequence}` (binary `image/jpeg` + `X-Frame-Sequence`
    header — same rationale as `media_handler.go`'s `streamImage` for why this one isn't huma-JSON);
    raw-chi Edge routes for poll/state/frame-upload. Chose to return a `{"continue":bool}` flag from
    the frame-upload response (one of the handoff's two suggested cancellation mechanisms) instead of
    a separate Edge poll route, since it needs no new endpoint and piggybacks on a call the Edge is
    already making every frame.
  - Wired in `cmd/api/main.go` with all six suggested env vars
    (`LIVE_PREVIEW_FPS/MAX_WIDTH/MAX_FRAME_BYTES/IDLE_SECONDS/MAX_SESSION_SECONDS/LONGPOLL_SECONDS`)
    plus one not in the handoff, `LIVE_PREVIEW_MAX_SESSIONS_PER_EDGE` (default 1) — added for the
    per-Edge concurrency cap the hub enforces, matching the Edge Agent's own "suggested 1 on Jetson"
    concurrency limit on the other side of the same constraint.
  - Edge Agent: `client.go` gained `PollLiveSession`/`PostLiveSessionState`/`PostLiveSessionFrame`;
    new `live_preview.go` (`RunLivePreviewPoll`, wired into `main.go` alongside `RunCapturePoll`) runs
    one persistent `ffmpeg -f mjpeg` process per session (TCP transport, `fps`/`scale`/`-q:v` driven by
    the config the Edge receives when it claims a session), a hand-rolled JPEG SOI/EOI scanner
    (`readMJPEGFrames`) with a bounded buffer so a stream that never produces an EOI can't grow memory
    unbounded, and latest-frame-wins dropping (`pushLatestFrame`) so a slow uploader doesn't queue
    stale frames behind ffmpeg's stdout pipe. FFmpeg is tied to the session's cancellable context; a
    20-minute hard local safety-net timeout backstops the backend's own expiry in case a
    disconnect/restart is ever missed. Never captures/logs ffmpeg stderr into any error path, so the
    RTSP URL can't leak through a failure report — same discipline as the existing `CaptureFrame`.
  - **Verification:** `go build`/`go vet`/`go test ./...` green on both repos. `go test -race
    ./internal/hub/...` and `go test -race ./...` (edge-agent) both clean — this environment has no
    local C compiler for `-race` (`CGO_ENABLED=1` needs `gcc`, unavailable here), so both race runs
    were done inside a throwaway `golang:1.24` Linux container with the repo bind-mounted, not on the
    host. 25 new tests total: 11 hub tests (one-active-per-camera, per-Edge cap, claim-once,
    terminal-transition rejection, push/get frame, terminal-frame rejection, subscribe/notify, sweep
    expiry+slot-release, and a multi-goroutine producer/consumer/edge-poller stress test) + 13 usecase
    tests (disabled camera, wrong project, unknown ID, wrong Edge for both frame-push and state-report,
    oversized frame, bad content-type, valid frame accepted, sequence-ordering semantics of
    `after=`, lazy expiry, idempotent stop, immediate claim, poll timeout) + 8 edge-agent tests
    (multi-frame extraction, garbage-between-frames resync, oversized-frame drop-and-resync,
    early-stop callback, context-cancellation, latest-frame-wins dropping, ffmpeg arg construction,
    camera lookup). Rebuilt the local Docker stack twice (once after wiring the handler, once — not
    needed again since no further AI Service changes followed) and confirmed clean startup with no
    huma schema-collision panic (the exact bug class hit earlier this session with `capture_handler.go`)
    plus all three browser-facing routes present in `/openapi.yaml`.
  - **Known limitations / not done at the time:** Frontend was out of scope per explicit user
    confirmation in this step — see the following Change Log entry for its delivery later the same
    day. Not deployed to any environment (local build/test verification only — no Jetson hardware
    test of the actual FFmpeg MJPEG pipeline, no live end-to-end browser↔backend↔Edge run). The
    acceptance checks listed in §7.1 that require a real camera/Edge/browser
    (motion-within-3-seconds, Stop-kills-ffmpeg-within-3-seconds, actual unauthorized-access attempts
    over the network) are unverified — only the logic they depend on has unit coverage.
    `LivePreviewHub` is single-instance-only by construction (no Postgres backing at all, stronger
    than `CaptureHub`'s "latency-only" replica caveat — a second `ai-service` replica would not share
    sessions at all).
- **Edge-camera Live Preview (§7.1) — Frontend delivered (same day, follow-up to the entry above).**
  User confirmed the in-progress, uncommitted edits to `EdgeCameraCapture.tsx`/`AddMediaDialog.tsx`/
  `DatasetsTab.tsx`/`EdgeTab.tsx` seen earlier were finished/paused and safe to build on top of.
  - New `lib/cameraCaptureApi.ts`: typed API module per CLAUDE.md's API-layer rules, covering both
    the existing one-shot capture-requests flow (moved out of `EdgeCameraCapture.tsx`, previously
    inlined `aiFetch` calls) and the new live-session flow. `{data: ...}` envelope unwrapping and
    `CameraCaptureApiError` conversion follow `workflowApi.ts`'s established `request<T>` pattern.
    The frame endpoint (`getLiveFrame`) is handled separately from `request<T>` since it returns raw
    `image/jpeg` (or 204) with an `X-Frame-Sequence`/`X-Session-Status` header, not a JSON envelope.
  - `lib/aiAuth.ts`: `aiFetch` gained an optional `signal?: AbortSignal` passthrough (additive,
    non-breaking) — needed so the frame long-poll loop can be cancelled immediately on Stop/camera
    change/unmount instead of waiting out an in-flight ~15s server-side long-poll.
  - `EdgeCameraCapture.tsx` refactored: `<img>` preview fed by successive `aiFetch`-authenticated
    frame fetches converted to revocable `blob:` object URLs (old URL always revoked before the new
    one is assigned, and on every cleanup path). States implemented: `connecting` (spinner, no frame
    yet) → `live` (frame showing) → `reconnecting` (small overlay badge on top of the last-good frame
    after a transient poll error) → `stopped` / `error` (terminal, shown as placeholder text/banner).
    Buttons: **Start Live** / **Stop** (toggled by state) and **Capture to Dataset** — the latter is
    untouched in behavior (still the one-shot `dataset_capture` request) and was verified to remain
    independent of live-session state (different backend session entirely). A `useEffect` cleanup
    keyed on `cameraId` calls the same stop path on camera change as on unmount, satisfying "reset
    session when camera selection changes." JWT never appears in a query string or `<img src>` — every
    frame is fetched via `aiFetch` (Authorization header) and only the resulting Blob becomes the
    `<img>` source.
  - Start Live is disabled when no camera is selected or the selected camera's heartbeat-reported
    `status === 'no_signal'`.
  - Legacy direct-RTSP proxy UI: already dead-code-gated behind `{false && ...}` in
    `AddMediaDialog.tsx` from prior work — confirmed still unreachable, left as-is (matches §7.1's
    "remove/keep unreachable" either-or wording).
  - **Verification:** `npx tsc --noEmit` — zero new errors; the two pre-existing errors
    (`useMarkerStatus.ts`, `release/page.tsx`'s chart formatter) are unchanged and untouched by this
    work. `npm run build` fails at the same pre-existing `useMarkerStatus.ts` error (confirmed via
    `git diff --stat` that file has zero changes from this work) — full production build could not be
    verified end-to-end because of that unrelated, already-known blocker, not because of anything
    added here.
  - **Known limitations:** no runnable dev-server/browser exercise of the actual Start Live → frame
    → Stop flow in this session (no live Jetson/camera available) — only static type/build-adjacent
    checks. `reconnecting` state's 1.5s retry-and-loop has no backoff/attempt cap; a persistently
    broken session will retry until the backend's own session TTL expires it, not fail fast locally.
- **Edge-camera Live Preview — first real-browser bug found and fixed, AI Service deployed to
  production (2026-07-29, same day, real end-to-end debugging with the user).** User exercised the
  actual running dev-server frontend (pointed at the real `192.168.89.15` gateway) and reported two
  issues in sequence, both root-caused with production log/DB evidence rather than guesswork:
  - **"RTSP camera dropdown is empty"** — turned out to be a stale browser bundle, not a real bug:
    prod DB (`192.168.89.11`) confirmed the project's Edge had exactly 2 active, enabled cameras
    (post-dedup-migration state), and prod `ai-service` logs confirmed `GET
    /v1/projects/traffic-stop/edges` and `.../edges/edge` were both returning real 200s with
    non-trivial payloads (480B/798B) — the data path was healthy end-to-end. Resolved by a hard
    refresh; not a code change.
  - **Clicking Start Live → browser console `404 (Not Found)`** — a real gap: the AI Service binary
    actually running on `192.168.89.10` at the time still predated this session's Live Preview work
    (which had only been build/test-verified locally, never deployed — recorded as such in the
    entries above). The frontend was correctly calling `POST
    /v1/projects/{project_key}/cameras/{camera_id}/live-sessions`, but that route simply didn't
    exist yet on the deployed backend. Fixed by building and deploying the current `ai-service`
    image to `192.168.89.10` (no migration needed — this feature has no Postgres table). Confirmed
    post-deploy: container stable, `/health` 200, and `live-sessions` operations
    (`create-live-session`, `get-live-session`, `stop-live-session`) present in the live
    `/openapi.yaml`.
  - **Still not fully working end-to-end and expected to stay that way until Edge Agent is also
    deployed:** creating a session will now succeed (no more 404) and poll for status, but every
    real device on the fleet is still running an Edge Agent binary from before this session's
    `RunLivePreviewPoll`/`live_preview.go` work — no running Edge will ever claim the session, so
    Start Live will sit in `pending`/`connecting` until the session's own hard-expiry timeout, not
    because of a new bug but because the Edge side hasn't been redeployed to any physical device.
    Edge Agent deployment (building for the target architecture, e.g. Jetson ARM64, and updating the
    binary on-device) was not performed in this session and needs a separate deploy step before Live
    Preview can work all the way through.
- **Edge-camera Live Preview — `create-live-session` panic (`WriteHeader(0)`) found and fixed,
  redeployed (2026-07-29, later same day).** After the deploy above, clicking Start Live produced a
  new symptom: browser console showed repeated `GET .../live-sessions/undefined/frame?after=0 404`.
  Root-caused via prod `ai-service` container logs (`docker logs jmadmin-ai-service-1`), which showed
  the *actual* `POST .../live-sessions` call returning HTTP status `000` (connection aborted) with a
  full Go panic: `panic: invalid WriteHeader code 0`, originating from
  `huma.Register[...].func1 → writeResponseWithPanic → transformAndWrite → chiContext.SetStatus`.
  - **Root cause:** in huma v2.36.0, when a handler's output struct has a field literally named
    `Status` of kind `int`, huma uses that field's runtime value verbatim as the HTTP status code —
    it does **not** fall back to the operation's `DefaultStatus` when the field is left at its zero
    value, contrary to what was assumed when `CaptureRequestAcceptedOutput`/`LiveSessionAcceptedOutput`
    were written (confirmed by reading `processOutputType`/`Register` in the vendored huma source).
    Both `capture_handler.go`'s `acceptedOutput()` and `live_preview_handler.go`'s
    `createLiveSession()` construct their output struct without ever setting `.Status`, so every call
    panics attempting `WriteHeader(0)`. The frontend then proceeds past a broken/empty response as if
    `session.id` existed, producing the literal string `"undefined"` in the next request's URL — same
    failure shape as the earlier `capture-requests/undefined` bug, but with a different root cause
    (that one was a Postgres `22P02`-as-500 gap; this one is a huma output-struct contract gap).
  - **Fix:** explicitly set `Status: http.StatusAccepted` in `acceptedOutput()`
    (`capture_handler.go`) and `Status: http.StatusCreated` in `createLiveSession()`
    (`live_preview_handler.go`) — the only two `Status int` output fields in the handler package
    (confirmed via `grep -n "Status int" internal/handler/http/*.go`), so this fix is exhaustive for
    the currently known instances of the class. **New discipline going forward: any huma output
    struct with a `Status int` field must always have it set explicitly by every code path that
    constructs one — never rely on `DefaultStatus` as an implicit fallback.**
  - **Verification:** `go build ./...`, `go vet ./...`, `go test ./...` all pass. Rebuilt/pushed/
    deployed to `192.168.89.10` (`docker compose pull ai-service && up -d --force-recreate
    ai-service`); confirmed `/health` 200 and container stable post-recreate.
  - The `undefined`/404 symptom was confirmed gone after this deploy (session IDs are now real
    UUIDs), but a **new** symptom appeared immediately after: the browser showed an endless
    "connecting" spinner with no console errors, and prod `ai-service` logs showed ~60
    `GET .../live-sessions/{id}/frame` requests completing in ~400µs each within about one second
    (should be an ~18s long-poll each) — a hot loop, not the intended slow poll.
- **Edge-camera Live Preview — frame long-poll hot-loop found and fixed, redeployed (2026-07-29,
  same day, third fix in this chain).** Root-caused by first proving the Go long-poll logic itself
  was correct (a standalone repro calling `livepreview.UseCase.GetFrame` directly against the real
  `hub.LivePreviewHub` blocked the full 18s as designed), then proving the full HTTP path was also
  correct in isolation (stood up the local Docker stack, created a real project/edge/camera row,
  minted a session via `POST .../live-sessions`, and `curl`'d `GET .../frame` directly — it blocked
  the full 18.0s and returned 204, exactly as intended). Since the server-side logic was proven
  correct twice over, the remaining difference had to be something only a **browser** (not `curl`)
  enforces.
  - **Root cause:** neither the Go CORS middleware (`cmd/api/main.go`) nor the gateway nginx config
    (`192.168.89.15`) ever set `Access-Control-Expose-Headers`. Custom response headers
    (`X-Frame-Sequence`, `X-Session-Status`) are invisible to browser JS by default — `curl` sees
    them fine (not CORS-restricted), but `response.headers.get('X-Session-Status')` in
    `cameraCaptureApi.ts`'s `getLiveFrame` silently returned `null` in the actual browser even on a
    terminal (expired/failed/stopped) session. `EdgeCameraCapture.tsx`'s `pollFrames` only stops
    looping when it reads a terminal `sessionStatus` from that header — since it never could, a
    session that had already gone terminal (e.g. hit its idle/hard expiry with no Edge ever
    claiming it) caused the frontend to loop calling the frame endpoint as fast as the JS event loop
    allowed, forever, with no backoff and no visible error — exactly the "just spins, nothing in the
    log" symptom reported.
  - **Fix:** added `w.Header().Set("Access-Control-Expose-Headers", "X-Frame-Sequence,X-Session-Status")`
    next to the existing CORS headers in `cmd/api/main.go`'s router-level CORS middleware (the only
    place that sets `Access-Control-*` headers for real GET/POST responses — nginx's `add_header`
    CORS lines only fire on its own short-circuited `OPTIONS` preflight response, never on the
    proxied GET, so there is no duplicate-header risk from setting this in Go only).
  - **Verification:** `go build ./...`, `go vet ./...`, `go test ./...` pass. Rebuilt/pushed/
    deployed to `192.168.89.10`; confirmed live via `curl -D -` against the real gateway
    (`https://192.168.89.15`) with an `Origin` header set — response now includes
    `Access-Control-Expose-Headers: X-Frame-Sequence,X-Session-Status`.
  - Also confirmed via the local Docker-stack repro that a legitimate (non-hot-looped) frame poll
    request from `curl` was already timing correctly at 18.0s before this fix — this fix's scope is
    specifically making the *browser* able to read the two custom headers, not the poll timing.
- **Edge Agent (with Live Preview) deployed to the real Jetson device (2026-07-29, same day,
  fourth step in this chain).** The device at `192.168.55.1` (`user-desktop`, aarch64 Jetson,
  already registered as this project's Edge for `traffic-stop`, systemd-managed
  `edge-agent.service`, previously running an older binary from before this session's
  `RunLivePreviewPoll`/`live_preview.go` work — confirmed by its capture-snapshot logs stopping
  short of ever mentioning live preview) is the one real piece of hardware available for
  end-to-end verification.
  - Cross-compiled `GOOS=linux GOARCH=arm64 CGO_ENABLED=0 go build` (edge-agent is a single-package
    Go module with no CGO dependencies — confirmed via `go.mod`/imports — so no ARM64 toolchain or
    cross-container build was needed). `go vet ./...` and `go test ./...` passed first.
  - Deployed via `scp` to `/tmp` on the device, then `sudo systemctl stop edge-agent`, replaced
    `/usr/local/bin/edge-agent`, `chmod +x`, `sudo systemctl start edge-agent` — confirmed via
    `md5sum` match between the local build and the deployed binary, and via
    `journalctl -u edge-agent` showing a fresh start (`starting edge-agent v1.0.0 ... project=traffic-stop`,
    `heartbeat every 30s cameras=2`) with the correct existing Edge identity/token (no
    re-registration needed — `/var/lib/edge-agent/config.json`/`token` were untouched).
  - Follows the packaging pattern already recorded in `edge-agent/` from an earlier hand-off (a
    Thai-language note describing a `tar.gz` + `install.sh` one-click setup used for the *first*
    install) — this update reused the device's existing systemd unit/config in place rather than
    re-running that installer, since only the binary itself needed to change.
  - First Start Live click after this deploy confirmed the claim worked (device log:
    `[live-preview] session ec469019...: streaming camera cam1`), but the browser never showed a
    picture — investigated next.
- **Edge-camera Live Preview — ffmpeg silently dropping every frame, found and fixed, redeployed to
  the Jetson (2026-07-29, same day, fifth and final step in this chain — feature confirmed working
  end-to-end).** With the Edge successfully claiming sessions, `ai-service` logs showed the browser's
  frame poll cleanly long-polling and timing out with 204 every ~18s, but **zero**
  `POST .../live-sessions/{id}/frames` calls ever arrived from the Edge — the ffmpeg process itself
  never produced output, despite `session ...: streaming camera cam1` having logged successfully
  (that log line only confirms `ffmpeg.Start()` succeeded, not that any frame was ever read).
  - **Root cause, confirmed by running the exact `liveFFmpegArgs` command by hand on the Jetson**:
    this camera's RTSP stream emits non-monotonic/invalid PTS/DTS. ffmpeg's `-vf fps=5,...` filter
    needs valid input timestamps to decide which frames to keep, so every single frame was silently
    dropped (`PTS ... invalid dropping`) and the process produced 0 bytes of output over a 6s test —
    while exiting with status 0, so nothing about it looked like a failure to the Go code watching
    it. The existing one-shot snapshot capture path (`camera.go`) uses different ffmpeg flags
    (`-vframes 1`, no `fps` filter) and was never affected, which is why capture-to-dataset had
    already been working fine on this same camera all session while live preview silently produced
    nothing.
  - **Fix:** added `-fflags +genpts -use_wallclock_as_timestamps 1` to `liveFFmpegArgs` in
    `edge-agent/live_preview.go` — regenerates usable timestamps from wall-clock arrival time.
    Re-ran the same hand command with the new flags on the Jetson and confirmed real output (42
    frames / ~6.8 MiB over an 8s test, steady ~5.2fps).
  - **Verification:** `go build ./...`, `go vet ./...`, `go test ./...` pass (existing
    `TestLiveFFmpegArgs_ContainsExpectedFlags` still passes — it only asserts specific flags are
    present, unaffected by the additions). Cross-compiled `GOOS=linux GOARCH=arm64 CGO_ENABLED=0`,
    redeployed to the Jetson the same way as the prior binary swap (`scp` + `systemctl
    stop/cp/chmod/start`), `md5sum`-verified.
  - **Confirmed working end-to-end by the user in the browser** — Start Live now shows a live,
    updating camera image. Per design (plan.md §7.1), this is a **frame-poll relay**, not a
    `multipart/x-mixed-replace` MJPEG stream: the Edge decodes persistent ffmpeg output into
    discrete ~5fps JPEG frames and uploads each one; `ai-service` holds only the single latest frame
    in memory (no video encoding/buffering); the browser long-polls `GET .../frame?after=N` (≤18s)
    and swaps a `blob:` object URL per frame. It looks like live video but is architecturally a
    "give me the next frame" loop, chosen to reuse the existing long-poll/relay pattern without a
    real streaming/WebSocket path.
  - **Known follow-up, not fixed this session (minor, non-blocking):** rapid Stop→Start clicks can
    briefly hit "at max concurrent sessions (1)" on the Edge side, because the Edge's own local
    semaphore only releases when its current ffmpeg loop notices the next frame-upload response says
    `continue: false` — there's a short window after a `DELETE` where the hub has already freed its
    slot but the Edge hasn't yet. Self-resolves within a few seconds; not a data-loss or correctness
    issue, just a transient rejection a user could see if they click too fast.
- **Edge Workflow Process Supervisor delivered — Phase 7 item 1 (2026-07-29, same day).** First time
  a published Workflow actually *runs* anywhere: the Edge Agent now discovers its desired
  deployments, prepares an isolated Python runtime, assembles and runs the published code via
  `configure_workflow()`, and reports status back. Implementation plan approved and executed per
  plan mode; full design rationale is in the approved plan (secrets deferred to Phase 10, `/v1/internal/*`
  auth gap fixed as part of this work).
  - **AI Service:** `ListDeploymentsByEdge` repo method; `DeploymentHub` (wake-signal, mirrors
    `CaptureHub`); usecase additions `ListDesiredForEdge`/`LongPollDeploymentsForEdge`/
    `GetWorkflowVersionForEdge` (the last authorized as "Edge has a non-removed deployment
    referencing this version," not a bare ID lookup); every deployment mutation now calls
    `hub.Notify`. Moved the five `/v1/internal/*` routes to authenticated `/v1/edge/*` (bearer token +
    ownership checks) and added two new Edge routes: `GET /v1/edge/deployments` (long-poll,
    cursor-based — see below) and `GET /v1/edge/workflow-versions/{id}`.
  - **Edge Agent:** new `client.go` methods (`PollDeployments`, `GetWorkflowVersion` — cached
    forever by version ID since immutable, `PostDeploymentStatus`, runtime-installation methods);
    `workflow_source.go` (`assembleWorkflowSource` — concatenates enabled `python_main` blocks
    ordered by `order`; `mergeConfigOverrides`; `buildBootstrapScript` — embeds definition/context as
    base64 JSON, calls `configure_workflow()` then runs the assembled code); `deployment_supervisor.go`
    (`RunDeploymentSupervisor` — reconcile loop, runtime prepare via the existing but
    previously-never-invoked `RuntimeManager.Prepare`, process launch/kill/crash-backoff, status
    reporting); wired into `main.go`; minimal deployment status added to the local status API.
  - **Verification:** `go build`/`go vet`/`go test` (including `-race`) clean on both repos. Full
    manual local end-to-end run (local `docker-compose` `ai-service` + a real local `edge-agent`
    binary against a real Python venv): published a trivial Workflow, created a deployment, confirmed
    `pending → deploying → starting → running → stopped` on a clean 30s exit, confirmed explicit
    Stop kills the process within ~4s, confirmed killing the process externally is detected and
    triggers an automatic restart.
  - **Six real, previously-hidden bugs found and fixed during that verification** (none were part of
    the original plan — all surfaced only by actually running the feature end-to-end, not by
    `go test` alone):
    1. **`workflow_versions.runtime_hash VARCHAR(64)` too narrow** — `CreateRuntimeLock`
       (`workflow_runtime.go`) always produces a `"sha256:"`-prefixed 71-character value; every
       workflow publish with a resolved runtime lock had been failing with a raw Postgres "value too
       long" 500 **since that column was first added** — nobody could ever successfully publish a
       Workflow version in this environment before now. Fixed via `migrations/024_widen_runtime_hash.sql`
       (widens both `workflow_versions.runtime_hash` and `workflow_runtime_artifacts.runtime_hash` to
       `TEXT`, matching `workflow_runtimes.runtime_hash` which was already `TEXT`).
    2. **`GetWorkflowVersionByID`/`GetDeployment` used `SELECT *`** — both tables have columns
       (`runtime_lock_json`/`runtime_hash`/`runtime_status`; `install_progress`/`install_message`)
       that `domain.WorkflowVersion`/`domain.WorkflowDeployment` have no matching fields for, so
       sqlx's `GetContext` failed every call with a "missing destination name" scan error — silently
       surfaced as a generic error the callers mapped to 404, masking the real cause. Fixed by using
       explicit column lists (matching the pattern already used by `ListDeployments`/
       `ListDeploymentsByEdge`), and `GetWorkflowVersionByID` now actually selects the runtime-lock
       columns it needs for this feature (its only prior caller, the event usecase, never needed
       them, so the gap went unnoticed until now).
    3. **Hub `Unsubscribe` race** (`capture_hub.go`, `deployment_hub.go`, and
       `live_preview_hub.go`'s `UnsubscribeFrame`/`UnsubscribeEdge`) — `Notify`/`notifyFrameSubs`
       copy the subscriber list and send *outside* the lock, so a concurrent `Unsubscribe` closing
       the same channel could race a send-on-closed-channel panic. Caught by `go test -race` on the
       new deployment long-poll tests (which exercise faster subscribe/unsubscribe cycles than the
       existing capture/live-preview tests happened to). Fixed by no longer closing these channels in
       `Unsubscribe` at all — every consumer receives via a single `select`, never `range`, so an
       unclosed, dropped channel is safe; this is a real, previously-latent bug in the *existing*
       `CaptureHub` too, not just the new `DeploymentHub`. (Left `job_hub.go`'s `Unsubscribe`
       untouched — its WebSocket consumer genuinely relies on the close-driven `ok` check to
       terminate a `for`-loop, a different consumer pattern.)
    4. **Long-poll cursor design, iterated twice live:** the first version compared the post-wait
       snapshot against one captured *before* waiting, which made a deployment that already existed
       before the poll started invisible until the full 18s timeout. The fix for that (return
       immediately whenever the list is non-empty) was itself wrong: once a deployment is
       long-running (the common case), its mere presence made every poll resolve instantly forever —
       a slow-motion version of the exact hot-loop the CORS-header fix eliminated on the Live Preview
       frame-poll path earlier this session. Final design: `GET /v1/edge/deployments?since=<cursor>`,
       an opaque SHA-256 fingerprint of the snapshot (id/status/both revisions per deployment) —
       exactly generalizing the frame-poll's `after=N` cursor from a single sequence number to a
       whole-list fingerprint. Returns instantly when `since` doesn't match current truth (including
       the very first call), blocks (hub-notified, 18s ceiling) otherwise.
    5. **`deploymentShouldRun` was missing `"starting"`** — `startDeployment` reports status
       `"starting"` right before `cmd.Start()`; the very next reconcile pass (woken almost instantly
       by that same status report, per the cursor design above) read `"starting"` back, didn't
       recognize it as should-run, and stopped the process it had just launched — confirmed live via
       temporary debug logging: `"process started (pid X)"` was reliably followed by
       `"launch_failed: context canceled"` for a second, duplicate attempt a moment later. Fixed by
       adding `starting`/`building_runtime`/`downloading`/`installing` to the should-run set.
    6. **Desired-status and this-edge's-own-observed-status share one DB column** — there's no
       separate column, so the instant a crash is reported as `"failed"`, the *next* poll's desired
       state also reads `"failed"`, which is correctly not should-run — permanently preventing
       `scheduleRestartOrDrop`'s own backoff-retry from ever getting a chance to fire (its own status
       report defeated it). Fixed with a narrow `retryEligible` exception: a `"failed"` deployment
       stays eligible to retry only while *this Edge* still holds a live in-memory entry for it (i.e.
       it was this Edge's own crash, not a hard stop from the browser or a deployment it never
       attempted). A deployment with no local entry stays exactly what `"failed"` means: not
       auto-resurrected.
  - **Known limitation, not fixed this session:** crash-backoff-restart timing is bounded by the
    poll's own ~18s ceiling rather than the intended fast exponential schedule (2s, 4s, 8s...) — once
    the crash is reported, nothing server-side changes again to wake the long-poll early at the
    2-second mark, so the retry effectively waits out the full poll deadline instead. The deployment
    *does* still restart automatically with no external intervention (confirmed live), just slower
    than designed. A local ticker inside `RunDeploymentSupervisor` (independent of the server
    long-poll) would tighten this — left for Phase 7's "restart policy + crash backoff" Next item,
    since this increment's scope was "make it run and recover automatically at all," not tune retry
    latency.
  - **Also flagged, not fixed (pre-existing, unrelated to this change):** a `-race` failure in
    `internal/usecase/capture`'s `TestCreateDirect_FulfillsAsyncAndFailsClosed` (confirmed via `git
    diff` to be untouched this session); `SELECT *` on `workflow_runtime_sessions`,
    `workflow_executions`, `workflow_runtimes`, and `workflow_runtime_installations` in
    `postgres_workflow.go` — the same shape of risk as bug #2 above, but not exercised by this
    feature's code path, so not confirmed broken.
  - **Not yet done** (Phase 7's remaining "Next" items, unaffected by this delivery): full
    crash-survival of local supervisor state across an Edge process restart (re-discovers from the
    backend on every restart today — acceptable, not seamless resume); resource limits; the secret
    vault (Phase 10); real functional verification of HTTP/MQTT/Storage/Database Tools beyond "runs
    without crashing"; Interactive Sessions (Phase 8); tighter crash-backoff timing (see above).
- **Deployment Model Download + Revision Reconcile delivered — Phase 7 gap items #1 and #4
  (2026-07-29, same day).** Closes two gaps flagged right after the process-supervisor delivery
  above: (1) the supervisor ran Python code but never downloaded the specific model artifact a
  deployment's `ModelVersionID` points to, so `ModelTool.predict()` silently fell back to a generic
  Ultralytics built-in instead of the project's trained model; (2) `deployed_revision` never got
  written back, so a browser operator had no way to tell whether an Upgrade/Start had actually
  converged on the Edge. Implementation plan approved and executed per plan mode.
  - **AI Service:** `ReportDeploymentProgress` (repo/usecase/handler) gained an optional
    `deployedRevision *int`, `COALESCE`d into `deployed_revision` — only the Edge's `"running"`
    report ever sends a non-nil value (the moment it has actually converged on that revision). New
    Edge route `GET /v1/edge/deployments/{deployment_id}/model` (bearer-token + ownership-checked,
    same pattern as the other `/v1/edge/deployments/*` routes): 404 if the deployment has no
    `ModelVersionID`, otherwise resolves via the existing `modelUC.GetModelVersion` and returns a
    presigned-style URL built the same way `EdgeHandler.heartbeat`'s existing project-wide model
    delivery already does (reused `domain.ModelDownloadInfo`, no new type). `NewWorkflowHandler` now
    takes `modelUC`/`s3`/`bucket`, mirroring `NewEdgeHandler`'s existing constructor shape.
  - **Edge Agent:** `client.go` gained `GetDeploymentModel` (treats 404 as a normal "no model
    referenced" outcome, not an error) and `PostDeploymentStatus` gained the `deployedRevision`
    param; `deployment_model.go` (new) — `syncDeploymentModel` downloads into a **per-deployment**
    directory (`RuntimeDir/deployments/{id}/model/`), deliberately separate from the existing
    project-wide heartbeat model mechanism's shared `ModelDir/current` symlink (`model_sync.go`,
    untouched) so a Workflow deployment never fights that symlink with whatever else uses it; reuses
    `model_sync.go`'s existing `download()` helper rather than duplicating it. `workflow_source.go`
    gained `injectModelKeyIfUnset` — points a Model Tool node's `model_key` at the downloaded local
    path, but only when the Workflow author left it empty (never overrides an explicit path or
    Ultralytics built-in name like `"yolov8n.pt"` the author configured deliberately).
    `deployment_supervisor.go` wires both in: model sync runs after runtime `Prepare` succeeds and
    before writing the bootstrap script (skipped entirely, no-op, when `ModelVersionID` is nil — the
    common case); `report("running", ...)` now passes `&d.DesiredRevision` as the converged
    revision, every earlier status report in the pipeline keeps passing `nil`. Also had to fix
    `c.get()` (`client.go`) to return `*HTTPError` instead of a plain `fmt.Errorf` — it was the only
    one of the file's three request helpers (`post`/`postMultipart`/`get`) not returning a typed
    error, which `GetDeploymentModel`'s 404-is-not-an-error handling needed to detect reliably; no
    existing caller of `get()` type-asserted on its error, so this was a safe, backward-compatible
    fix, not a breaking change.
  - **Verification:** `go build`/`go vet`/`go test` (+ `-race`) clean on both repos, including new
    unit tests for the `deployed_revision` `COALESCE` behavior, `syncDeploymentModel` (nil-is-noop,
    downloads via a real `httptest.Server`, skips a redundant re-download, propagates failures,
    picks `.onnx` for `device_type=mobile`), and `injectModelKeyIfUnset` (sets when author left it
    empty, never overrides an explicit value, no-ops when there's no model). Full manual local
    end-to-end (same harness as the process-supervisor delivery): uploaded a real file to local
    MinIO, inserted a `model_versions` row, pointed a deployment's `ModelVersionID` at it — confirmed
    the Edge downloaded it into the per-deployment path (not the shared `models/current.pt`, which
    the pre-existing project-wide heartbeat mechanism also correctly still populated independently,
    proving the two paths coexist without conflict), confirmed `deployed_revision` reached `1`
    matching `desired_revision` once status hit `running`, and confirmed clearing `ModelVersionID`
    back to nil on the same deployment made the model-sync step a true no-op (no `model/`
    subdirectory created at all) — the no-model regression case from the prior increment still
    works identically.
  - **Not yet done:** bumping `desired_revision` alone (via Upgrade) on an already-`running`
    deployment does not currently trigger a restart to pick up the new revision — the reconcile loop
    only decides to (re)launch based on status transitions (not yet tracked, or crashed-and-past-backoff),
    not on a revision-number mismatch against an already-tracked, still-running process. This is a
    distinct "upgrade-in-place" feature, not part of what "revision reconcile" (item #4) was scoped
    to mean here (reporting convergence), and stays on Phase 7's "Next" list alongside upgrade/rollback.
- **Upgrade-in-place restart + tighter crash-backoff timing delivered (2026-07-29, same day).**
  Closes both gaps flagged immediately above. Entirely contained in `edge-agent` (`client.go`,
  `deployment_supervisor.go`) — no ai-service changes needed, since `desired_revision` was already
  exposed on `DeploymentDTO` and the existing cursor-based `PollDeployments`/`reconcile` design
  (delivered with the process supervisor) already reacts fast to any real server-side change.
  - **Upgrade-in-place:** `deploymentProc` gained `runningRevision int` (set alongside the existing
    `report("running", ...)` call that already computes `&d.DesiredRevision`) and `upgrading bool`.
    A new pure function `needsUpgradeRestart(p *deploymentProc, desiredRevision int) bool` — gated on
    `status == "running"` specifically so an Upgrade bumped mid-launch never interrupts that launch —
    is checked in `reconcile()`'s existing per-deployment loop; on a mismatch it cancels the process
    with `upgrading = true` (not `stopping`). `startDeployment`'s exit handler checks `upgrading`
    *before* the existing `intentional`/crash branches and, when true, skips every status report
    entirely and just removes the entry — `UpgradeDeployment` (ai-service) never touches the
    `status` column, so there is nothing to reconcile it to, and reporting `"stopped"`/`"failed"`
    here would have made the very next poll's desired status look should-not-run and stranded the
    upgrade half-finished (the same status-field-conflation trap `retryEligible` already works
    around for crash restarts — documented in both places now). The next reconcile pass (already
    running, no extra wake needed) sees the ID as no-longer-alive and relaunches fresh against the
    new revision/definition/config through the ordinary start-loop path.
  - **Tighter crash-backoff timing:** the long-poll only wakes early on a *server-side* change, so a
    purely local condition — a computed backoff window elapsing — went unnoticed until the poll's own
    ~18s deadline, since nothing remote changes again once a crash is already reported. Added one
    more goroutine in `RunDeploymentSupervisor`: a 1s `time.Ticker` that re-runs `reconcile` against
    whatever desired-state snapshot was last cached (`DeploymentSupervisor.desired`, behind its own
    small mutex), independent of whether the network poll is currently blocked. `reconcile` already
    only touches shared state under `s.mu`, so calling it concurrently from both this ticker and the
    poll loop needed no new locking — confirmed via `-race`.
  - **Verification:** `go build`/`go vet`/`go test` (+ `-race -count=5`, given this change is
    specifically about concurrency) clean. New unit tests: `TestNeedsUpgradeRestart` (table-driven —
    running+mismatch fires, matching revision doesn't, mid-launch statuses are never interrupted,
    already-stopping/already-upgrading don't re-fire) and a decision-logic replica confirming an
    upgrading exit reports nothing. Full manual local end-to-end (same harness as the prior two
    deliveries): started the trivial 30s Workflow, called `POST .../upgrade` mid-run — confirmed the
    old process was killed and a new one launched with **no visible `stopped`/`failed` status flip**
    in between, confirmed `deployed_revision` caught up to the bumped `desired_revision` once the new
    process reported `running`. Separately, killed a running process externally and timed the
    restart precisely via log timestamps: crash at `17:01:35`, relaunch at `17:01:37` — **exactly the
    intended 2s first-backoff window**, versus up to ~18s before this fix.
  - **Not yet done:** subsequent backoff attempts (4s, 8s, 16s, 30s-capped) were not individually
    re-timed this session — only the first 2s window was directly measured — though
    `scheduleRestartOrDrop`'s existing backoff-computation logic (unit-tested previously) is
    unchanged, only *how promptly it gets checked* changed. Rollback (reverting to a previous
    version on repeated upgrade failure) is still not implemented — stays on Phase 7's "Next" list.
- **First live proof that a deployed Workflow's `tools.event.emit()` reaches ingestion — and one
  more real bug found and fixed (2026-07-29, same day).** Phase 13.2 (Edge Delivery) had been marked
  ✅ based on code inspection (`configure_workflow` visibly wires the right context fields), but
  nothing had ever actually run a published Workflow with a real Event Output node until now.
  - Published a version with a `python_main` block calling `tools.event.emit('event_1', {...})` in a
    loop alongside an `event`-type node (`event_type: "test.tick"`, `persistence_mode:
    "full_payload"`), deployed it through the process supervisor, and watched the durable spool
    (`edge-agent/event_spool.go`) dispatch to `POST /v1/edge/events` — every attempt came back **403
    "event does not belong to authenticated edge"**.
  - **Root cause:** `deployment_supervisor.go`'s bootstrap-context construction (added in the
    process-supervisor delivery) passed `cfg.ProjectKey`/`cfg.EdgeKey` — this device's own
    human-readable config keys (`"repro"`, `"edge1"`) — as `project_id`/`edge_id` in the context
    handed to `configure_workflow()`. `EventTool.emit` embeds those verbatim into the envelope, and
    `eventuc.Ingest` (ai-service) authorizes by comparing `envelope.EdgeID` **directly** against the
    authenticated Edge's database UUID (`internal/usecase/event/usecase.go`) — a human key can never
    match a UUID, so every single emit was rejected. This is exactly the kind of gap unit tests
    couldn't catch (`buildBootstrapScript`'s own tests only verify it faithfully embeds whatever
    context map it's given — the bug was in what the *caller* supplied, not that function).
  - **Fix:** added `ProjectID`/`EdgeID` to edge-agent's `DeploymentDTO` (`client.go`) — ai-service's
    `GET /v1/edge/deployments` already sends both (the domain struct always had them, just
    unmapped/discarded on the Edge side) — and extracted the context-building into a new
    `deploymentEventContext(d DeploymentDTO) map[string]string` (`deployment_supervisor.go`) that
    uses `d.ProjectID`/`d.EdgeID` instead.
  - **Verification:** `go build`/`go vet`/`go test` (+ `-race`) clean; new regression test
    `TestDeploymentEventContext_UsesRealUUIDsNotConfigKeys`. Re-ran the exact same live scenario
    end-to-end: all 5 emitted events reached `GET /v1/projects/repro/events` with correct
    `project_id`/`edge_id`/`deployment_id`/`workflow_version_id`, correct `source.node_id`/`tool_key`,
    and full `payload` retained per the published `full_payload` contract. Phase 13.2's "auto-bind"
    checkbox is now backed by an actual live proof, not just a code-reading inference.
  - **Not yet done:** only `full_payload` was exercised; `none` (no retained payload) and
    `aggregate_only` (not yet implemented anywhere) remain unverified against a real deployed
    Workflow. Phase 13.1's dead-letter path and schema catalog are still open, as before.
- **Event schema catalog + field-discovery API delivered — Phase 13.1's last two open items
  (2026-07-29, same day).** Answers "what Event types exist in this project, and what fields does
  each one have?" without the caller needing to know internal Workflow node IDs/tool keys.
  **Scope decision:** the catalog is derived from Events that have **actually been ingested**
  (`GROUP BY event_type, schema_version, workflow_version_id` over `workflow_events`), not from
  scanning every published version for `event`-type nodes — a declared-but-never-emitted Event type
  would be a discoverable dead end otherwise, defeating the point of field discovery for someone
  about to build a query.
  - New repo method `ListEventTypeSummaries` (one grouped query); new domain types
    `EventTypeSummary`/`EventField`. Generalized the private `eventContract(definition, toolKey)`
    (used during ingestion) into a shared `findEventNode` scan, adding `eventContractByType(definition,
    eventType, schemaVersion)` for the catalog's lookup path (which has no tool_key to go on). New
    `eventFieldsFromSchema` flattens JSON Schema's flat `properties`/`required` (the only shape Event
    Output authoring produces — matches `validatePayload`'s own assumption) into discoverable
    `[]EventField`. New usecase methods `ListEventTypeCatalog(ctx, projectID)` and
    `DiscoverFields(ctx, projectID, eventType, schemaVersion)` (a thin single-type read for callers
    that don't need the full catalog, e.g. a future query builder validating one field name).
  - New routes: `GET /v1/projects/{project_key}/events/catalog` (`list-event-catalog`) and
    `GET /v1/projects/{project_key}/events/catalog/{event_type}/fields?schema_version=N`
    (`discover-event-fields`), both `requireAuth`, same project-scoping pattern as the existing
    `list-project-events`.
  - **Another huma schema-collision panic caught before it could ship** (same known bug class from
    earlier this session): `DiscoverEventFieldsOutput.Body.Data` was initially an anonymous inline
    struct, which got the synthesized name `"DataStruct"` and collided with an unrelated handler's
    own anonymous `Body.Data` — `panic: duplicate name: DataStruct` at server startup, caught
    immediately by the standard "rebuild and boot the local stack" verification step, not shipped.
    Fixed by extracting an explicitly-named `eventFieldsDTO` type — the same discipline already
    applied to every other DTO this session.
  - **Verification:** `go build`/`go vet`/`go test` (+ `-race`) clean; new unit tests for
    `eventContractByType` (finds by type+schema_version, `ErrContractMissing` on mismatch),
    `eventContract` still finding by `tool_key` (regression guard for the shared-scan refactor),
    `eventFieldsFromSchema` (required-vs-optional, empty-schema returns empty-not-nil), and
    `ListEventTypeCatalog`/`DiscoverFields` against a fake repo/reader. Manual local verification
    reused this session's already-ingested `test.tick` Events (no new deploy needed): the catalog
    endpoint correctly reported `event_type: "test.tick"`, `count: 5`, and
    `fields: [{name: "tick", type: "integer"}]` matching the published `output_schema`; the
    field-discovery endpoint returned the same fields for a known type and a clean `404` for an
    unknown one.
  - **Not yet done:** Analytics Query Layer (13.3) and Dashboard Builder (13.4) still don't exist —
    this catalog is the foundation they need, not those features themselves. No frontend UI consumes
    this yet (Event History screen, next on the list, is the first candidate).

- **Event History screen (frontend) delivered.** Sixth tab (`Event History`) added to the per-project
  page (`app/index/ai-initiative/[key]/page.tsx`), alongside Datasets/Labeling/Model/Edge/Workflow,
  following the same mounted-but-hidden tab-panel convention (`key={projectKey}` forces a clean
  remount on project switch).
  - New `EventHistoryTab.tsx` (`app/index/ai-initiative/`): server-driven pagination (MUI
    `TablePagination` bound to the list endpoint's `total`/`limit`/`offset`, not client-side slicing
    like `ModelVersionsTab`'s versions grid), an event-type filter `Select` populated from the new
    catalog endpoint (shows type, schema version, and ingested count per option), and an
    expandable-row payload viewer (only rendered when a row actually carries a payload — `none`-mode
    Events have nothing to expand).
  - `lib/workflowApi.ts` gained `EventField`/`EventCatalogEntry` types and two methods —
    `getEventCatalog(projectKey)` and `getEventCatalogFields(projectKey, eventType, schemaVersion?)`
    — both non-paginated single-envelope reads using the existing `request<T>()` helper (not
    `requestEnvelope`, which is reserved for the paginated list shape already used by `listEvents`).
  - **Verification:** `npx tsc --noEmit` clean for every file this change touched or added
    (`lib/workflowApi.ts`, `EventHistoryTab.tsx`, `[key]/page.tsx`) — the two errors `tsc` reports
    workspace-wide (`app/hooks/useMarkerStatus.ts`, `app/index/release/page.tsx`) are pre-existing,
    unrelated to this change (confirmed via `git diff`/`git log` showing neither file touched this
    session or by this change) and also block `npm run build`'s typecheck step workspace-wide.
    **Not verified in a running browser**: no dev server was up at task start, and starting one hit a
    pre-existing, unrelated parse error in `app/index/ai-initiative/AddMediaDialog.tsx` (an
    unbalanced JSX close, already present as an uncommitted modification before this task, not
    touched by this change) that breaks the same import chain (`AddMediaDialog` → `DatasetsTab` →
    `[key]/page.tsx`) the new Event History tab now also lives on. Both blockers are pre-existing and
    out of this task's scope — flagging per the frontend Definition of Done rather than claiming
    visual verification that didn't happen.

- **Retention cleanup delivered.** `full_payload` Events already carried an `expires_at` (set at
  ingest as `occurred_at + retention_days`, existing behavior) but nothing ever purged rows past
  that window — the retained-forever gap this closes.
  - `EventRepository` (`internal/repository/interfaces.go` + `postgres_event.go`) gained
    `PurgeExpiredEvents(ctx) (int64, error)`: `DELETE FROM workflow_events WHERE expires_at IS NOT
    NULL AND expires_at <= NOW()`, using the `idx_workflow_events_expiry` partial index that already
    existed for exactly this query (migration already had it; nothing new to add there). `none`-mode
    Events (`expires_at` is always `NULL`) are never touched, matching the existing "never retained
    a payload" contract.
  - `event.UseCase` gained `PurgeExpired(ctx)` (thin passthrough) and `RunRetentionSweeper(ctx,
    interval)` — a ticker-loop background job mirroring the existing `hub.LivePreviewHub.RunSweeper`
    pattern already used in this codebase (`cmd/api/main.go` already ran that one via
    `go livePreviewHub.RunSweeper(...)`), so this introduces no new background-job shape, just a
    second instance of the established one.
  - Wired in `cmd/api/main.go`: `go eventUC.RunRetentionSweeper(context.Background(),
    getEnvDuration("EVENT_RETENTION_SWEEP_SECONDS", 1*time.Hour))` — configurable via env var,
    defaults to hourly.
  - **Verification:** `go build`/`go vet`/`go test ./...` clean. New unit test
    `TestPurgeExpired_RemovesOnlyPastRetentionWindow` (fake repo extended with per-event
    `expires_at` tracking + an overridable clock) proves exactly the expired event is removed and
    the fresh one survives. **Manual local end-to-end proof**: brought up the local docker-compose
    stack with `EVENT_RETENTION_SWEEP_SECONDS=5`, inserted a real row directly into `workflow_events`
    with `expires_at` 10 days in the past (real FK-valid project/version/deployment/edge ids from the
    seed data), and observed the sweeper's own log line
    `[event] retention sweep purged 1 expired event(s)` fire on the next 5s tick, with the row
    confirmed gone from Postgres immediately after.
  - **Known limitation:** the sweeper is a single in-process ticker with no distributed lock — safe
    today (one `ai-service` replica) but would double-purge harmlessly (not double-delete, since the
    `WHERE` clause is idempotent) if ever run with multiple replicas; not a concern until this service
    is horizontally scaled.

- **`none`-mode persistence live-verified end to end — found and fixed a real ingestion-read bug.**
  `aggregate_only` is still rejected at authoring time (`validateEventToolConfig` in
  `workflow_handler.go`, unchanged — reserved for 13.3/13.4), so it isn't buildable yet and wasn't in
  scope here; only `none` was actually verifiable.
  - **Bug found:** `domain.WorkflowEvent.Payload` was a plain `json.RawMessage`, which has no
    `sql.Scanner`. Every event read so far this session used `full_payload` (a non-NULL payload
    column), so this path was never exercised. The first real `none`-mode Event ever read back
    (`GET /v1/projects/{key}/events`) hit a NULL `payload` column and failed with
    `sql: Scan error on column index 12, name "payload": unsupported Scan, storing driver.Value type
    <nil> into type *json.RawMessage` — a 500 on every list/get call touching a none-mode row, i.e.
    the entire `none` mode was unusable end-to-end despite ingestion accepting it correctly.
  - **Fix:** new `domain.NullableJSON` (`internal/domain/event.go`) — a `json.RawMessage`-shaped
    type implementing `Scan`/`Value`, scanning SQL NULL as a nil payload instead of erroring.
    `WorkflowEvent.Payload` changed from `json.RawMessage` to `NullableJSON`; the two call sites that
    constructed/converted it (`event.UseCase.Ingest`, `postgres_event.go`'s insert) updated to match.
  - **Verification:** `go build`/`go vet`/`go test ./...` clean. New domain-level unit tests
    (`internal/domain/event_test.go`): scanning `nil` leaves an empty payload, scanning `[]byte`
    copies (not aliases) the source, scanning an unsupported type errors, `Value()` returns nil for
    an empty payload. **Manual local end-to-end proof** (the real gap this item existed to close):
    published a new Workflow version with an Event node configured `persistence_mode: "none"`
    (`event_type: "test.tick_none"`), deployed it to a real edge-agent process against the local
    stack (bearer token via `rotate-edge-token`, Python 3.12 venv, `PYTHONPATH` pointed at
    `python_tools/`), and let it run its `tools.event.emit()` loop for real. All 5 emitted events
    reached ingestion (`202`) before the fix; `GET .../events` and the schema catalog both 500'd on
    them — confirming the bug — until the fix was rebuilt into the local stack, after which the same
    5 events listed correctly with `persistence_mode: "none"`, no `payload` field in the JSON (not
    `null` — correctly omitted), and `expires_at IS NULL` confirmed directly in Postgres (retention
    cleanup correctly never touches never-persisted payloads). The schema catalog also correctly
    listed `test.tick_none` alongside the pre-existing `test.tick` (`full_payload`) entry side by
    side, proving both modes coexist correctly for the same project.
  - **Incidental environment note (not a product bug):** hit an unrelated Windows `MAX_PATH` failure
    (`ensurepip` failing inside a venv created under a ~230-char nested scratchpad path) while setting
    up this test — worked around by using a short local runtime dir (`C:\eatest\`) for the manual
    verification only; not a real platform constraint (production Edge deployments don't run from
    deeply nested temp paths) and required no code change.

### 2026-07-30

- **Workflow editor/runtime schema mismatch fixed.** The React Flow editor persisted its private
  graph shape (`type: main/tool`, top-level `code_blocks`, `nodeKey`, generic animated edges)
  directly to AI Service, while validation and Edge execution require `main_node_id`, one
  `python_main` node with `data.blocks`, per-tool `data.tool_key`, and `tool_binding` edges. Added an
  explicit editor-to-API serializer and the reverse parser for reopening canonical/legacy drafts;
  main-to-tool connections are normalized to tool-to-main, new tool-to-tool connections are
  rejected by the editor, and Publish now always saves the canonical draft first so merely opening
  and publishing an old workflow migrates it. Regression tests cover canonical serialization and
  runtime-definition round trips. Verification: four frontend definition tests, frontend
  typecheck/lint/optimized build, and AI Service workflow-handler tests pass.
- **Product rebranded to TIANYAN.** Replaced the former PMIS SMART AI / EdgeVision product name
  across user-facing frontend copy, browser metadata, package metadata, workspace/component
  runbooks, service descriptions, runtime-library branding, seed display data, and release examples.
  Monitoring browser storage and drag MIME identifiers now use `tianyan-*`; the old PMIS storage key
  is retained only as a one-time compatibility fallback that migrates an existing saved diagram and
  then removes itself. Technical integration contracts (`ai-service`, `/srt-ai`, `srt-ai:admin`,
  registry namespace, environment variables, corporate SRT/Sumitomo assets and contacts) were
  intentionally not renamed. Verification: no old product-brand string remains, frontend
  typecheck/lint/optimized production build pass, and Edge Python runtime tools compile.
- **Legacy SCADA frontend removed after Monitoring replacement was confirmed.** The old hidden
  `training-ai` Mimic/SCADA tab was still statically imported and therefore remained eligible for
  the client bundle even though navigation had moved to Project & Edge Monitoring. Removed the
  SCADA component and its seven exclusively-owned editor/gallery/config files (5,731 source lines),
  removed the obsolete `mimic` tab, shifted Factory Mapping from tab index 4 to 3, and removed a
  first batch of independently-proven unused imports/state. ESLint unused findings fell from 133 to
  25 (the overall lint baseline is now 35 warnings, 0 errors, including non-dead-code hook/image
  warnings). Verification: repository reference search found no remaining SCADA import or mimic
  route, frontend typecheck and lint pass, and the optimized Next.js production build completes.
- **Deployment toolkit prepared; frontend deliberately deferred for npmmirror.** Added
  `deploy/deploy.ps1`, a non-secret example configuration, operator runbook, versioned Compose image
  overrides, and a frontend Dockerfile scaffold. `-Component all` currently builds/deploys only AI
  Service and AI Worker and creates the Edge Agent ARM64 artifact; Edge installation remains a
  documented manual step, and frontend is excluded until its Docker dependency install uses
  npmmirror. The script defaults to dry-run, requires `-Execute` for registry/remote mutations, and
  leaves database migrations as a separate reviewed operation. Verification: PowerShell parser and
  `git diff --check` passed; dry-run generated the expected backend/worker SSH and Compose commands
  without executing them; the existing ARM64 artifact was found and its SHA256 verified. No remote
  deployment was performed.
- **Phase 0 repository foundation implemented and locally verified; remote required-check
  activation remains.** Replaced placeholder READMEs with root/per-component runbooks, added safe
  environment templates, environment topology, release/rollback procedure, five ADRs, compatibility
  policy, `platform-version.yaml`, Dependabot, Gitleaks config, and a six-job GitHub CI workflow
  covering all four builds plus migrations/security/manifest validation. Enabled a Next 16 ESLint
  baseline (0 errors; 161 visible legacy warnings), fixed the two pre-existing TypeScript failures,
  removed two unused frontend FFmpeg binary packages that made `npm ci` fail behind the organization
  proxy, and moved a plaintext worker SSH credential out of source into server-only environment
  variables (the old credential must be rotated operationally). Verification: clean `npm ci`,
  frontend lint/typecheck/production build; AI Service and Edge test/vet/build; Linux ARM64 Edge
  cross-build; Python compileall; all three container builds; all migrations from empty PostgreSQL;
  current-tree and Git-history Gitleaks scans; frontend restored and HTTP 200 on port 6789. Local
  Go race execution was unavailable because this Windows host has no C compiler; the Ubuntu CI jobs
  enforce `go test -race`. Phase remains In Progress only until the workflow is merged and its named
  checks are configured as required on `master`; enabling them before the workflow exists remotely
  would lock the branch, and this dirty shared worktree contains unrelated user feature changes.
- **Process supervisor rollback + memory resource limit delivered — closes out Phase 7.** Three real
  concurrency bugs found and fixed via live crash-loop testing before this could actually work.
  - **Scope decision, stated honestly:** ai-service's `POST .../workflow-deployments/{id}/upgrade`
    takes no body — it only bumps `desired_revision` on the deployment's existing, immutable
    `workflow_version_id`; `config_overrides` is set once at deployment creation and never updated
    afterward by any real endpoint. So today, "rollback to a previous *version*" in the sense of
    different published code isn't reachable through a single deployment's revision history — a
    deployment's script content never actually changes across an Upgrade in the current system.
    What this delivers instead, matching what's actually buildable: if a deployment crash-loops past
    `maxDeploymentRestarts` at *any* point after having once stabilized, it falls back to relaunching
    the last script/config that proved stable, rather than going dark. This still satisfies the
    practical intent (a bad restart never permanently kills a previously-working deployment) and is
    exactly the mechanism that would extend to real content-different rollback if `config_overrides`
    ever becomes updatable — verified live using a direct SQL `config_overrides` edit to simulate
    that future case (see below).
  - **edge-agent (`deployment_supervisor.go`):** `deploymentProc` gained `hasLastGood`/
    `lastGoodScript`/`lastGoodModelPath`/`lastGoodRevision`/`rolledBack`/`blockedRevision` and
    `killedForMemory`/`memoryUsedMB`. `startDeployment`'s launch/wait/report tail extracted into
    `launchAndSupervise(procCtx, client, runtimeMgr, cfg, d, entry, script, modelPath, revision)` —
    `revision` is what gets reported as `deployed_revision` if the launch reaches "running", so a
    rollback relaunch correctly reports the *old* good revision, not the still-desired bad one. A
    launch is promoted to "last known good" after surviving `stabilityWindow` (15s) unstopped. New
    `canRollBackFrom(entry, failedRevision) bool` (pure, unit-tested, mirrors `needsUpgradeRestart`'s
    existing extraction pattern): true iff a stabilized good launch exists, isn't the revision that
    just failed, and no rollback has already been attempted this crash-loop episode (one rollback per
    episode — if the rolled-back launch itself later fails past `maxDeploymentRestarts`, there's
    nothing better left to fall back to, so it gives up exactly like before rollback existed). New
    `scheduleRestartOrRollback` (replaces `scheduleRestartOrDrop` for post-launch failures;
    `scheduleRestartOrDrop` still handles pre-launch failures — runtime/model/definition errors —
    where there's no running process to roll back from). `needsUpgradeRestart` gained a
    `desiredRevision != p.blockedRevision` guard so a revision that just crash-looped and got rolled
    back from isn't immediately re-attempted forever — safe because ai-service's `desired_revision`
    only ever increases (`BumpDesiredRevision`), so a real new Upgrade always produces a fresh value
    that can never equal a previously-blocked one.
  - **edge-agent (`resource_limits.go`, new):** `enforceMemoryLimit(ctx, pid, limitMB, onExceeded)` —
    Linux-only (reads `/proc/<pid>/status`'s `VmRSS`; a documented no-op elsewhere, including this
    session's Windows dev/test loop — a safety net, not a portability requirement), polls every 5s,
    calls `onExceeded` once if the limit is passed. Wired into `launchAndSupervise`: on trip, kills
    the process, which flows into the *existing* crash/backoff/rollback path unchanged — a memory
    limit becomes just another crash reason, for free. New `Config.DeploymentMemoryLimitMB` (env
    `DEPLOYMENT_MEMORY_LIMIT_MB`, default 1024).
  - **Three real concurrency bugs found live** (all pre-existing or newly-introduced-then-caught,
    surfaced only because this session live-crash-looped a deployment for the first time all
    session):
    1. Reconcile's start-loop unconditionally allocated `entry := &deploymentProc{}` on *every*
       backoff-triggered relaunch, discarding `restarts`/rollback state each time — confirmed live: a
       crash-looping deployment retried forever at the first 2s backoff tier, never escalating to
       4/8/16/30s, so `maxDeploymentRestarts` (and therefore rollback) was structurally unreachable
       through the normal retry path. Fixed by reusing the tracked entry across a backoff relaunch;
       only a genuinely new (never-tracked) deployment ID still gets a fresh one.
    2. That fix alone introduced a duplicate-launch race: reusing the entry also reused its stale,
       already-elapsed `backoffAt`, so a second concurrent `reconcile()` pass (the 1s local ticker and
       the poll loop both call `reconcile()` independently) could see the same stale timestamp and
       launch a *second* goroutine for the same entry before the first had even failed once —
       confirmed live: a dozen+ duplicate process launches within the same second for one deployment
       ID. Fixed by clearing `backoffAt` to zero atomically, under the same lock, as the relaunch
       decision itself.
    3. The `upgrading`-exit branch unconditionally deleted the entry from `s.procs` (correct *before*
       rollback existed — there was no state worth keeping) — this silently discarded
       `hasLastGood`/`lastGoodScript` on every single Upgrade, so a subsequent crash-loop always got a
       fresh, zero-valued entry with nothing to roll back to. Confirmed live: an Upgrade to a broken
       config crash-looped all the way to "giving up after 6 restarts" with no rollback attempt at
       all, despite a genuinely stabilized good revision existing moments earlier. Fixed by keeping
       the entry tracked on an upgrading exit and setting `backoffAt` to already-elapsed instead —
       the very next reconcile pass picks it back up through the *same* reused-entry backoff-relaunch
       path a crash-retry uses, no separate relaunch mechanism needed.
  - **Verification:** `go build`/`go vet`/`go test ./...` (+ `-race`, golang:1.24 container) clean.
    New unit tests: `TestCanRollBackFrom` (table-driven, 4 cases), `TestNeedsUpgradeRestart` extended
    with `blockedRevision` cases, `TestReconcile_ReusesTrackedEntryAcrossBackoffRelaunch`,
    `TestReconcile_ClearsBackoffAtOnRelaunchToPreventDoubleLaunch`,
    `TestUpgradingExit_PreservesEntryForLaterRollback`, `TestEnforceMemoryLimit_*` /
    `TestReadProcessRSSMB_*` (disabled-when-zero, no-op-on-non-Linux, unknown-pid errors).
  - **Manual local end-to-end proof** (four live attempts against the local stack + a real edge-agent
    process + real Python subprocesses; the first three each surfaced one of the three bugs above,
    confirming each fix against reality before moving on): published a long-running Workflow version
    (`while True: tools.event.emit(...); sleep(2)` — the earlier session's 5-iteration test script
    exits normally in ~5s and can't stay "running" long enough to test an upgrade against, which was
    itself an early false start here), let a real deployment stabilize past `stabilityWindow`, then
    directly SQL-edited `config_overrides` to `{"event_none1": {"event_type": ""}}` (simulating the
    config-content-change case an eventual updatable-`config_overrides` endpoint would produce) and
    called the real `/upgrade` endpoint to bump `desired_revision`. On the fourth attempt (after all
    three bugs were fixed): the edge-agent correctly upgrade-restarted, crashed cleanly on the broken
    config (`RuntimeError: Published Event Tool config requires event_type and node_id`, no
    duplicate launches), backed off with genuinely escalating timing across single, non-duplicated
    crashes, and after exhausting retries logged `giving up on revision 5 after 6 restarts — rolling
    back to last-known-good revision 4` and relaunched revision 4 successfully. Confirmed via
    ai-service's own deployment-list API: `status: "running"`, `deployed_revision: 4` while
    `desired_revision` stayed at `5` (the still-broken one) — the deployment self-healed and stayed
    healthy instead of going dark, with no further crashes in the following 25s+ of observation.
  - **Known limitations:** only a memory limit is enforced (no CPU limit yet — noted as a Phase 7
    "Next" item); the memory-limit kill path itself was not live-exercised (Linux-only, this
    session's dev loop is Windows) — verified instead via unit tests of the enable/disable/no-op
    decision logic and the `/proc` parsing helper, plus manual reasoning that a `Kill()` flows into
    the already-live-verified crash/backoff/rollback path identically to any other process exit;
    rollback is scoped to one deployment ID's own revision history, not a cross-deployment or
    cross-workflow-version fallback.

- **Two user-reported video-predict bugs fixed** (Model Testing tab's "Run Video Prediction"):
  1. **Frontend/backend multipart field-name mismatch.** `POST /v1/projects/{key}/videos/predict`
     always 400'd. `test_model.tsx`'s `handleRunVideoPredict` sent the file under the field name
     `"video"`; `worker_handler.go`'s `predictVideo` reads `r.FormFile("file")` — every other upload
     handler in this file (`"file"` in 3 other places) uses that same name, so `"video"` was the
     outlier. Fixed by renaming the frontend's `formData.append` key to `"file"`.
  2. **`predict_video` jobs queued but were never claimed by any worker.** `ai-worker`'s
     `JobPoller._supported_job_types()` (`job_poller.py`) never included `"predict_video"` in any
     `WORKER_TYPE`'s advertised list — despite `job_runner.py`'s handler map already registering
     `predict_video_job` and being fully implemented. ai-service's `ClaimNextJobs` only ever claims
     `job_type IN (<whatever the worker declared as supported>)`, so every `predict_video` job sat
     `queued` forever with no code-level error on either side — matching the report exactly ("worker
     ไม่ได้รับ jobs predict video"). Fixed by adding `"predict_video"` alongside the existing
     `"predict"` entry for `WORKER_TYPE=training` (the only reachable type that already claimed
     `"predict"`; `WORKER_TYPE` is validated to `training|verify` only in `config.py`, so the
     `"export"`/default branches are unreachable dead code — updated for consistency but not
     load-bearing).
  - **Verification:** `npx tsc --noEmit` clean on the changed frontend file; Python `ast.parse` syntax
    check on the changed file (no test suite exists yet for `ai-worker` — none to run, matching its
    own CLAUDE.md's "tests / fixtures where present"). Not re-verified against a live GPU worker in
    this session (no GPU worker environment available here); the fix is a direct, minimal
    string-literal correction on both sides with an unambiguous root cause (grep-confirmed convention
    mismatch and grep-confirmed missing job-type declaration), not a logic change.

- **Critical fix: every Workflow tool node authored through the real editor UI failed to bind at
  runtime — found while designing per-node Model version selection, unrelated to that feature.**
  This retroactively changes the status of every "done" claim this session (and likely before it)
  about Camera/Event/Model/any tool node working end-to-end: all of that testing used hand-crafted
  JSON sent directly via `curl` with `tool_key` written in by hand, never the real UI's publish path
  — which has apparently never worked for any tool node.
  - **Root cause, two compounding shape mismatches** between what the real Workflow editor
    (`frontend/components/workflow/`) actually persists and what `ai-service`/`edge-agent` read:
    1. The frontend only ever writes `data.nodeKey` on a tool node — the literal string `"tool_key"`
       appears nowhere in the persisted node shape, only inside example-snippet *templates*
       (`{{tool_key}}`, textually substituted for the code shown in the UI's "Connected Functions"
       panel). Every runtime binding path (`configure_workflow()` in `edge-agent/python_tools/tools.py`,
       `validateWorkflowGraph`'s `tool_key`-required check) reads `data.tool_key`, which was therefore
       always empty.
    2. The frontend always sets a tool node's top-level `type` to the generic React Flow wrapper
       `"tool"` (one component renders every tool type) and puts the real type in `data.toolType` —
       never the other way around. `validateWorkflowGraph`'s registry lookup and event/camera dispatch,
       `findEventNode` (`internal/usecase/event/usecase.go`, used at Event **ingestion** time on every
       real Event), and edge-agent's `injectModelKeyIfUnset` all checked the top-level `type` directly
       against a specific string (`"event"`, `"camera"`, `"model"`) — never `data.toolType` — so none
       of them ever recognized a real UI-authored node.
  - Compounding: (1) alone made `validateWorkflowGraph` reject every real UI-authored tool node with
    `"tool_key is required"`, and since this validator runs *inside* `publishVersion`
    (`workflow_handler.go:1265`) before anything is stored, **no workflow with a tool node has ever
    been successfully published through the real UI** — confirmed via a direct repro (published
    exactly the JSON shape the real editor produces; got a 422 pre-fix). (2) would have blocked
    everything a second time even if (1) were fixed alone (`"unknown tool type: tool"`).
  - **No migration needed**: because (1) blocked publish outright, there is nothing already
    persisted to backfill — every fix here is forward-only.
  - **Fix, ai-service** (`internal/handler/http/workflow_handler.go`): new `backfillNodeToolKeys`
    (copies `data.nodeKey` → `data.tool_key` when the latter is empty) called in both `validateWorkflow`
    and `publishVersion` before `validateWorkflowGraph` runs — the `publishVersion` call site matters
    most, since `input.Body.DefinitionJSON` is what gets hashed and stored as the immutable definition.
    New `graphNodeType(topLevelType, dataToolType string) string` (prefers `data.toolType`, falls back
    to the top-level `type`) used everywhere `validateWorkflowGraph` previously checked `n.Type`
    directly against a specific tool type.
  - **Fix, ai-service event usecase** (`internal/usecase/event/usecase.go`): `eventGraphNode.Data`
    gained `ToolType`; new `(eventGraphNode).nodeType()` method (same prefer-toolType-else-type
    pattern) used by `findEventNode` — this is the one that matters at Event **ingestion** time, not
    just authoring.
  - **Fix, edge-agent** (`workflow_source.go`): `injectModelKeyIfUnset` now resolves each node's
    effective type the same way (`data.toolType` else top-level `type`) before checking `== "model"`.
  - **Verification:** `go build`/`go vet`/`go test ./...` (+ `-race` for edge-agent) clean across both
    repos. New regression tests, each asserting BOTH shapes work (the real UI's `type:"tool"` +
    `data.toolType`, and this session's own hand-authored `type` set directly, so neither this fix nor
    future ones silently break the other): `TestBackfillNodeToolKeys_*` (3 tests),
    `TestValidateWorkflowGraph_AcceptsRealFrontendNodeShape` /
    `_StillAcceptsHandAuthoredTypeShape`, `TestEventContract_FindsRealUIAuthoredNodeShape`,
    `TestInjectModelKeyIfUnset_RecognizesRealFrontendNodeShape`.
  - **Manual local end-to-end proof** (the real test this bug was hiding from all session): rebuilt
    the local stack with the fix, published a workflow definition in the *exact* shape the real
    frontend produces (an Event tool node with `type:"tool"`, `data.toolType:"event"`,
    `data.nodeKey:"event-1"`, deliberately **no** `data.tool_key` anywhere) — `POST .../validate`
    went from `"unknown tool type: tool"` to `valid: true`; publishing it and re-fetching the stored
    version confirmed `data.tool_key:"event-1"` was correctly backfilled into the immutable definition;
    deployed it to a real edge-agent process, and confirmed directly in Postgres that a real
    `test.uikey` event reached ingestion (`SELECT event_type, count(*) FROM workflow_events GROUP BY
    event_type` showed `test.uikey | 1`) — proving `configure_workflow()` actually bound the node's
    config from the real UI shape and `tools.event.emit()` succeeded end-to-end, the exact path that
    always failed before this fix.
  - **Known limitation:** only the Event path was live-verified end-to-end (ingestion depends on it);
    Camera/Model/HTTP/MQTT/Database/Storage/Timer/Variables nodes share the same
    `graphNodeType`/`nodeType()` fix at the *validation* layer (regression-tested), but their
    *runtime* binding (`configure_workflow()` → tool-specific Python class) was only confirmed
    correct by code inspection, not a live deploy — reasonable given `configure_workflow()`'s binding
    logic doesn't discriminate by tool type at all (binds any node with a non-empty `tool_key`), so
    the Event proof exercises the identical code path every other tool type goes through.

- **Model tool node: per-node model version selection, replacing the separate Deploy-dialog model
  step.** User-directed design change: a Model node's version is chosen directly in the node itself
  and published as part of the Workflow definition — the Edge that runs a deployment uses whatever
  model the node's own config says, not a value picked at deploy time. Scoped to the current
  project's own model versions only (a broader cross-project design was discussed and explicitly
  cancelled before any code was written for it).
  - **Config contract:** a Model node's `model_key` is either empty ("use this project's latest
    trained model version," re-resolved fresh on every Edge download request — never baked into the
    published definition) or a pinned `model_version_id` UUID (resolved once, stays pinned even after
    a newer version trains).
  - **Fix, ai-service** (`internal/handler/http/workflow_handler.go`): new `modelKeyForNode` /
    `stringField` helpers read a Model node's raw `model_key` out of a definition by `tool_key`/
    `nodeKey`. `edgeGetDeploymentModel` (`GET /v1/edge/deployments/{id}/model`, now requires a
    `node_key` query param) resolves per node: empty → latest version for the deployment's project;
    non-empty but not a valid UUID (an author-typed built-in name like `yolov8n.pt`) → 404, left for
    edge-agent/`tools.py`'s own fallback to handle; valid UUID → direct lookup **with a cross-project
    authorization check** (`ModelVersion.ProjectID != deployment.ProjectID` → 404, same message as
    "not found," so a workflow author can never use a guessed/pinned UUID to probe or exfiltrate
    another project's private model).
  - **Fix, edge-agent:** model download/injection changed from single-model-per-deployment to
    per-node. `listModelNodeKeys` enumerates every Model node's key in a definition; the deployment
    supervisor downloads each into its own directory
    (`RuntimeDir/deployments/{id}/model/{nodeKey}/`, via `client.GetDeploymentModel(cfg, depID,
    nodeKey)` + `syncDeploymentModel(cfg, depID, nodeKey, info)`); `injectModelKeysIfUnset` then
    **always overwrites** each Model node's `model_key` with its resolved local path (unlike the old
    single-model version, which only injected when empty — both "empty" and "pinned UUID" states are
    equally unusable by `tools.py` directly and must become a real local path). A node with no
    resolvable path (ai-service 404'd) is left untouched. Rollback bookkeeping
    (`deploymentProc.lastGoodModelPath` → `lastGoodModelPaths map[string]string`) threaded through the
    same way for consistency, not because rollback behavior itself changed.
  - **Fix, frontend:** `ModelToolProperties.tsx`'s model dropdown is now genuinely selectable (real
    `MenuItem`s bound to `model_key`, not an informational/disabled list) — "Latest trained version
    (auto-updates)" plus every real project model version by UUID. `WorkflowDeployDialog.tsx`'s
    "MODEL" section and all associated props/callbacks removed entirely per explicit user direction;
    Deploy no longer has (or needs) a model-selection step. Unrelated UX cleanup bundled into the same
    node-authoring pass at the user's request: the property dialog's read-only "Node Key" field is
    hidden, and key generation for every tool type (not just Model) now derives from the node's
    display name instead of its tool type, via the one shared `addTool` code path.
  - **Verification:** `go build`/`go vet`/`go test ./...` clean in ai-service and edge-agent;
    `npx tsc --noEmit` / `npm run build` clean in frontend. **Manual local end-to-end proof**, three
    cases against a real edge-agent process and two real model files in MinIO (`model_v1.pt` /
    `model_v2.pt`, distinct content, distinct `version_num`/`created_at`): (1) empty `model_key` on a
    real UI-shaped Model node resolved and downloaded the newer version (v2) into
    `.../model/model-1/model_v2.pt` with exactly its expected content; (2) a `model_key` pinned to a
    model version in a *different* project returned `404` from
    `GET /v1/edge/deployments/{id}/model?node_key=model-1`; (3) a `model_key` pinned to
    the *same* project's older version (v1) correctly returned v1's own download info
    (`version_num:1`, `model_v1.pt`'s exact content), proving an explicit pin overrides latest-version
    auto-resolution rather than being silently ignored.
  - **Known limitation:** case (1)'s downloaded artifact then failed to load with
    `ModuleNotFoundError: No module named 'ultralytics'` — expected/harmless, this local sandbox venv
    never had that package installed; the failure occurs strictly after resolution/download/injection
    all already succeeded, so it doesn't undermine the proof. A separately-found, unrelated bug
    (camera bindings sent via `parameter_values` as a flat `"nodeKey.camera_key"` key, but
    edge-agent's `mergeConfigOverrides` expecting a nested `{nodeKey: {camera_key: ...}}` shape) was
    flagged to the user but intentionally left unfixed pending direction — likely blocks any real
    deployment with a camera binding today.

- **Fix: camera bindings (and any other node-scoped deploy-time parameter) always crashed a
  deployment with `invalid_config_overrides`.** Follow-up to the limitation noted immediately above,
  fixed at the user's direction right after being flagged.
  - **Root cause:** `WorkflowTab.tsx`'s `createDeployment` sends camera bindings as a flat map,
    `{"<nodeKey>.<field>": <value>}` (e.g. `{"camera-1.camera_key": "camA"}`), and
    `createDeployment`'s handler (`workflow_handler.go`) stored `parameter_values` verbatim as
    `ConfigOverrides` with no transformation. edge-agent's `mergeConfigOverrides`
    (`workflow_source.go`) unmarshals `ConfigOverrides` straight into
    `map[string]map[string]any`, which fails on a flat string-valued map
    (`"cannot unmarshal string into Go value of type map[string]interface {}"`) — confirmed via a
    standalone repro before this session's earlier work paused on it. `startDeployment` treats that
    error as fatal (`fail("invalid_config_overrides", ...)`), so **every deployment with a camera
    binding failed before a Python process was ever launched.**
  - **Fix, ai-service** (`internal/handler/http/workflow_handler.go`): new
    `nestParameterValues(flat json.RawMessage) json.RawMessage` splits each flat key on its first
    `.` (a nodeKey can never contain one — frontend's `keyFromName` replaces every non-alphanumeric
    run with `-`) into the nested `{"<nodeKey>": {"<field>": <value>}}` shape edge-agent expects;
    keys with no `.` are dropped (nothing in the platform produces them); malformed JSON passes
    through unchanged so the real error surfaces elsewhere. `createDeployment` now calls this before
    storing `ConfigOverrides`, instead of using `input.Body.ParameterValues` directly. No
    frontend or edge-agent change needed — the frontend's dotted-key naming and edge-agent's nested
    contract are both left as-is; ai-service is the correct place to bridge them (it already owns
    dependency resolution/orchestration between the two).
  - **Verification:** `go build`/`go vet`/`go test ./...` clean. New tests:
    `TestNestParameterValues_ConvertsFlatDottedKeysToNestedShape`,
    `_HandlesMultipleNodes`, `_EmptyInputReturnsEmptyObject`, `_DropsKeysWithoutADot`,
    `_MalformedJSONReturnsInputUnchanged`. **Manual local end-to-end proof:** published a Camera
    tool node in the real UI shape, created a deployment with
    `parameter_values: {"camera-1.camera_key": "camA"}` — confirmed the stored `config_overrides`
    came back nested (`{"camera-1": {"camera_key": "camA"}}`); ran a real edge-agent process against
    it and confirmed the deployment reached `deployed_revision: 1` (its Python process actually
    launched — the `invalid_config_overrides` fatal path was never hit), failing only afterward on
    an unrelated, expected local-sandbox issue (`ModuleNotFoundError: No module named 'tools'`, a
    `PYTHONPATH` gap in this manual test invocation, not a real runtime bug).

- **Model tool node: removed the "Execution Device" control, added real YOLO inference tunables
  (IoU threshold, max detections, object tracking with persistent IDs) — user-directed.** The
  original device dropdown (Auto/CUDA GPU 0/CPU) mapped "Auto" to a hardcoded `device=0`, which
  would fail outright on any Edge without a GPU at index 0; ultralytics already auto-selects
  CUDA-if-available/CPU-otherwise on its own, so the control was both wrong and unnecessary. An
  intermediate "Image Size" (`imgsz`) control was added and then explicitly rejected by the user in
  favor of object tracking, so it was removed again before being kept.
  - **Fix, edge-agent** (`python_tools/tools.py`): `ModelTool.predict()` no longer passes any
    `device=` argument. New `iou`/`max_det` config fields (defaults `0.45`/`300`) are always passed
    to inference. New `track` boolean config field: when true, calls `model.track(..., persist=True)`
    instead of `model.predict(...)` — `persist=True` keeps ByteTrack's tracker state alive on the
    cached `YOLO` instance across calls, so repeated frames on the same node form one continuous
    track instead of restarting IDs every call. `_normalize_detections` now reads `boxes.id` (only
    populated by `.track()`) and adds a flat `track_id` field per detection when present; omitted
    entirely (not null) when tracking is off.
  - **Fix, ai-service** (`workflow_handler.go`): Model tool's `ConfigSchema` updated to
    `confidence`/`iou`/`max_det`/`track` (no `device`, no `imgsz`).
  - **Fix, frontend** (`ModelToolProperties.tsx`): removed the "Execution Device" `TextField`;
    added an "IoU Threshold" number field, a "Max Detections" number field, and an "Enable Object
    Tracking" `Switch` (with an inline explainer of `track_id` when on).
  - **Verification:** `go build`/`go vet`/`go test ./...` clean in ai-service and edge-agent;
    `npx tsc --noEmit` clean in frontend; Python `pytest` clean (9 tests in
    `test_tools_model.py`, including new `test_predict_passes_yolo_tunables_and_no_device_override`,
    `test_predict_defaults_yolo_tunables_when_unconfigured`,
    `test_predict_uses_track_when_enabled_and_returns_track_id`,
    `test_predict_omits_track_id_when_tracking_disabled`). Not live-deployed to a real Edge with
    ultralytics installed this round (same local-sandbox limitation noted in the entry above); the
    call-argument and output-shape assertions are the verification for this change.

- **Model tool node: track-based stability filtering + confidence smoothing (follow-up to object
  tracking, user-requested inference-time stability trick).** Two new config fields, only meaningful
  when `track` is on (they key off `track_id`): `min_track_frames` (a track must appear this many
  consecutive calls before its detections are reported — suppresses single-frame flicker/false
  positives) and `confidence_smoothing_window` (reports the mean of the last N raw confidences for
  that track instead of the current frame's alone).
  - **Fix, edge-agent** (`python_tools/tools.py`): new module-level `_track_state`/`_frame_counters`
    (per `tool_key`, per `track_id`: hit count, confidence history, last-seen frame) and
    `_apply_track_stability(tool_key, detections, min_track_frames, smoothing_window)` — increments
    each seen track's hit count and confidence history, drops detections whose track hasn't hit
    `min_track_frames` yet, replaces `confidence` with the rolling mean when smoothing is on, and
    prunes any track not seen for 30 calls so a long-running deployment's state doesn't grow
    unbounded. Detections with no `track_id` (tracking off) pass through untouched. `ModelTool.predict()`
    calls this after `_normalize_detections` only when `track` is on and at least one of the two
    fields is non-default (`> 1`) — zero-config behavior is unchanged.
  - **Fix, ai-service** (`workflow_handler.go`): Model tool's `ConfigSchema` gained
    `min_track_frames` (1-30, default 1) and `confidence_smoothing_window` (1-10, default 1).
  - **Fix, frontend** (`ModelToolProperties.tsx`): both fields render only while the "Enable Object
    Tracking" switch is on, alongside the existing `track_id` explainer.
  - **Verification:** `go build`/`go vet`/`go test ./...` clean in ai-service; `npx tsc --noEmit`
    clean in frontend; Python `pytest` clean (14 tests total in `test_tools_model.py`, 5 new:
    `test_apply_track_stability_suppresses_until_min_frames_reached`,
    `test_apply_track_stability_smooths_confidence_across_calls`,
    `test_apply_track_stability_passes_through_detections_without_track_id`,
    `test_apply_track_stability_prunes_stale_tracks`,
    `test_predict_applies_stability_filter_when_configured`). Not live-deployed to a real Edge with
    ultralytics installed this round (same local-sandbox limitation as the entry above).

- **Removed the standalone "Zone / ROI" tool node — duplicated Camera's own zone/ROI system
  (user-directed).** The Camera tool node already owns Detection Zones/ROIs end-to-end: drawn on a
  live camera frame in `CameraToolProperties.tsx`, stored in the Camera node's own `config.zones`
  (multiple named zones per camera), and read at runtime by `tools.camera.get_zones/in_zone/
  filter_by_zone`. The separate "Zone / ROI" tool type was a second, more primitive implementation
  (single unnamed polygon via `config.polygon`, no real dwell-time logic despite declaring
  `min_dwell_sec`) that was never wired into the frontend's property-editor dispatch (its
  `ZoneToolProperties.tsx` was already dead code, unreachable from the real UI) — a duplicate,
  confusing, and non-functional path with no reason to keep once flagged.
  - **Removed:** ai-service's `toolRegistry["zone"]` entry (`workflow_handler.go`) — the node no
    longer appears in `GET /workflow-tools` or the Add Tool palette. edge-agent's `ZoneTool` class,
    its `zone = ZoneTool()` singleton, and its `__init__.py` export. Frontend's
    `ZoneToolProperties.tsx` (already-dead file).
  - **Follow-up fix:** Camera's own `Runtime.Packages` never declared `shapely`, even though
    `CameraTool.in_zone`/`filter_by_zone` (the real, actively-used zone implementation) import it —
    only the now-removed "zone" tool type declared it, so removing that tool type would have quietly
    stopped `shapely` from ever being installed for the zone filtering that's actually in use. Added
    `shapely>=2.0` to Camera's own `Runtime.Packages` instead.
  - **Verification:** `go build`/`go vet`/`go test ./...` clean in ai-service and edge-agent;
    `npx tsc --noEmit` clean in frontend; Python `pytest` clean (pre-existing, environment-specific
    failure in `test_tools_event.py::test_emit_writes_atomic_spool_record` on Windows — a
    POSIX-permission-bits assertion that Windows `chmod` can't satisfy — unrelated to this change,
    not introduced by it). Confirmed via grep that no remaining reference to the removed tool exists
    anywhere in any of the four repos.

- **Fix: `ResolveRuntime` never resolved any tool's declared runtime packages for a real UI-authored
  workflow — found while live-testing a full Camera→Model→Event→Logs flow end to end.** A second,
  independent instance of the same "editor never produces the shape this function expects" bug class
  as the `tool_key` fix earlier this session, this time in package resolution instead of graph
  validation.
  - **Root cause:** `ResolveRuntime` (`workflow_runtime.go`) only treated a node as "connected" (and
    thus contributing its tool type's declared packages) if a graph edge of type `"tool_binding"`
    pointed from it to the main node — but the real Workflow editor never creates such an edge (nodes
    are referenced purely by `tool_key` inside Python code text; `configure_workflow()` itself binds
    any node with a non-empty `tool_key`, with no edge gating at runtime either). Every real
    UI-authored workflow therefore resolved **zero** packages, silently — so `RuntimeManager` on the
    Edge never installed anything a real tool needed (confirmed live: a Model node's deployment
    reached `ModuleNotFoundError: No module named 'ultralytics'`, previously mis-attributed to "this
    local sandbox never had it installed" — it was actually never even requested).
  - **Fix:** `connectedTools` now includes every node in the graph except the main node itself,
    resolving each one's effective type via the same `graphNodeType(topLevelType, dataToolType)`
    preference used by the earlier `tool_key` fix (prefers `data.toolType`, falls back to top-level
    `type`) — matching how `configure_workflow()` actually binds nodes, not a graph-edge convention
    nothing produces.
  - **Verification:** `go build`/`go vet`/`go test ./...` clean. New
    `ai-service/internal/handler/http/workflow_runtime_test.go`:
    `TestResolveRuntime_ResolvesPackagesWithoutToolBindingEdges`,
    `TestResolveRuntime_StillResolvesHandAuthoredTypeShape`, `TestResolveRuntime_SkipsMainNodeItself`.
    **Manual local end-to-end proof:** published a real UI-shaped workflow (Camera + Model tool
    nodes, no edges) — the stored `runtime_lock_json.packages` went from `[]` to
    `["opencv-python-headless","Pillow","shapely","ultralytics"]`.

- **Fix: `translateRuntimeLock` emitted a malformed pip requirement line for any package resolved to
  a range constraint instead of an exact version — found immediately after the fix above, live, on
  the very first real package resolution.** `ResolveRuntime` does not pin every package to one exact
  version — a package coming only from a tool's declared range constraint (e.g. Camera's
  `opencv-python-headless ">=4.8,<5"`) keeps that raw constraint string in `RuntimePackage.Version`
  for `pip` itself to resolve. `translateRuntimeLock` (edge-agent, `deployment_supervisor.go`)
  unconditionally wrapped every version with `==`, producing
  `opencv-python-headless==>=4.8,<5` — `pip` rejected it outright
  (`ERROR: Could not find a version that satisfies the requirement opencv-python-headless<5,==>=4.8`),
  blocking every deployment with any tool-only (non-exact) package requirement, which in practice is
  nearly all of them.
  - **Fix:** new `pipRequirementLine(name, version string) string` — a version string starting with
    a comparison operator (`>=`, `<=`, `==`, `!=`, `~=`, `>`, `<`) is concatenated as-is; a bare
    version number still gets `==` prefixed for an exact pin.
  - **Verification:** `go build`/`go vet`/`go test ./...` clean. New
    `TestTranslateRuntimeLock_RendersRawConstraintWithoutDoubleEquals` (existing
    `TestTranslateRuntimeLock_RendersPinnedRequirements` continues to cover the exact-version case
    unchanged). **Manual local end-to-end proof:** the same Camera+Model deployment above reached
    `deployed_revision: 1` (its Python process actually launched, past the point this bug used to
    block at) — confirmed a real `pip install` attempt for `opencv-python-headless<5,>=4.8` (correct
    syntax) rather than the old malformed string.

- **Feature: internal PEP 503-compatible package index, so Edges with no public internet (but local
  network access to ai-service) can `pip install` the packages their deployed Workflows need —
  user-directed, admin-managed.** The two bugs above were necessary but not sufficient: even with
  correct package resolution, `pip install` had nowhere to fetch from on an Edge with no public
  internet. Design (confirmed with user): **admin pre-uploads wheel files** (no per-workflow/user
  upload), served as a PEP 503 "simple index" so edge-agent's existing `pip install --index-url`
  mechanism works completely unmodified.
  - **New, `ai-service`:** migration `025_python_package_files.sql` — `python_package_files` table
    (FK'd to `python_package_registry.name`; a package must already exist and be `allowed = true`
    before a file can be attached — the registry stays the single allowlist gate, this table just
    tracks "does this allowed package have an installable artifact uploaded"). New
    `domain.PythonPackageFile`; `PackageRepository` gained `ListPackageFiles`/`ListPackagesWithFiles`/
    `CreatePackageFile`/`GetPackageFile`/`DeletePackageFile`; `packages.UseCase` gained
    `UploadPackageFile` (validates the package is allowed, computes sha256, stores to MinIO under
    `packages/{normalized name}/{filename}`, records the row) and `DeletePackageFile` (DB row is
    authoritative; a failed best-effort storage delete just leaves a harmless orphaned object).
    New admin routes: `GET`/`DELETE /v1/admin/python-packages/{package_name}/files[/{file_id}]`
    (huma, admin-only, same pattern as existing package-registry admin routes) and
    `POST /v1/admin/python-packages/{package_name}/files` (raw chi multipart — huma isn't used for
    file bodies in this codebase, mirrors `worker_handler.go`'s `uploadArtifact`). New **public,
    unauthenticated** routes `GET /v1/pip/simple/` and `GET /v1/pip/simple/{package_name}/` render
    plain PEP 503 HTML — package links now point at short-lived signed URLs for curated objects under
    `packages/`, with a `#sha256=...` fragment pip verifies automatically. The index remains
    deliberately unauthenticated:
    packages are non-secret and admin-curated, and `pip install --index-url` has no mechanism to
    attach a bearer token (pip is a separate process edge-agent shells out to, not an HTTP call
    edge-agent's own `Client` makes) — reachable only because an Edge with no public internet still
    reaches `ai-service` over its local network already, for heartbeat/deployments.
  - **Found while wiring this up:** the global JWT middleware (`pkg/middleware/auth.go`) 401'd every
    request to the new `/v1/pip/simple/` routes before they ever reached the handler — its
    `workerPaths` exemption list (for `SERVICE_TOKEN`-gated and genuinely public routes) didn't
    include the new prefix. Added `/v1/pip/simple/` to it, with a comment distinguishing "no auth at
    all" from the list's other `SERVICE_TOKEN`-authenticated-elsewhere entries.
  - **Fix, `edge-agent`:** `RuntimeManager.allowedURL` (from `Config.PackageIndexURL`, env
    `PACKAGE_INDEX_URL`) was only ever *compared against* `RuntimeInstallSpec.IndexURL` — since
    nothing in `ai-service`'s `RuntimeLock` ever sets `IndexURL`, it was always empty and the whole
    mechanism was unreachable dead code; a locally configured `PACKAGE_INDEX_URL` was silently never
    used. New `resolveIndexURL(specIndexURL, allowedURL string) string`: an explicit
    `spec.IndexURL` (if ai-service ever sets one) wins; otherwise falls back to the edge's own
    configured `allowedURL`. `ai-service` needs no change to make this work — an Edge already knows
    its own reachable `ai-service` address (same host as `SERVER_URL`); an admin sets
    `PACKAGE_INDEX_URL=${SERVER_URL}/v1/pip/simple/` once per Edge at provisioning time.
  - **New, `frontend`:** extended the existing admin page (`app/index/admin/python-packages/page.tsx`)
    with a per-package "Files" dialog — list uploaded wheels with size/uploader, upload via a file
    picker (multipart through the existing `aiFetch`, which already supports `FormData` bodies
    unmodified), delete with confirmation. No new page, no new `lib/*Api.ts` module (this page already
    made all its calls inline).
  - **Verification:** `go build`/`go vet`/`go test ./...` clean in ai-service and edge-agent;
    `npx tsc --noEmit` clean in frontend. New tests: `packages.UseCase`'s
    `TestUploadPackageFile_RejectsUnknownPackage`, `TestUploadPackageFile_RejectsNotAllowedPackage`,
    `TestDeletePackageFile_NotFoundReturnsErrNotFound` (via a new `fakePackageRepo`, matching this
    codebase's existing fake-repo test style — `*storage.S3` is a concrete struct with no existing
    mock/fake anywhere in this codebase, so the actual upload-succeeds path is covered by the manual
    proof below instead, matching how `mediauc`/`captureuc` handle the same constraint);
    `edge-agent`'s `TestResolveIndexURL_FallsBackToAllowedURLWhenSpecEmpty`,
    `_PrefersExplicitSpecValue`, `_EmptyWhenNeitherConfigured`; `pkg/middleware`'s new
    `TestAuth_ExemptsPipSimpleIndexFromJWT`, `TestAuth_StillRejectsUnauthenticatedAdminRoutes` (this
    package had no test file before). **Manual local end-to-end proof:** hand-built a minimal valid
    wheel (`testinternalpkg-1.0.0-py3-none-any.whl`, a name that exists nowhere else, public PyPI
    included — ruling out any accidental fallback to the public index masking a real result),
    registered it as an allowed package, uploaded it through the new admin endpoint, confirmed
    `GET /v1/pip/simple/` and `.../simple/testinternalpkg/` rendered correct unauthenticated HTML
    with a working download link and matching sha256; published a workflow declaring it as a runtime
    package, deployed it to a real edge-agent process with `PACKAGE_INDEX_URL` set to the local
    index, and confirmed the resulting runtime venv actually contains
    `testinternalpkg-1.0.0.dist-info` and successfully `import testinternalpkg` — proving the full
    admin-upload → simple-index → `pip install --index-url` → real installed package path end to end.
  - **Known limitation:** admin-only upload (no per-workflow/user upload — confirmed scope); no
    auth/signing on the simple index or download links (confirmed scope, see reasoning above); no
    multi-arch/cross-platform wheel tagging system — admin uploads whatever wheel file(s) they have,
    `pip`'s own filename-tag matching decides applicability (matches the already-tracked "arch
    artifacts" backlog item in Phase 6, not solved by this feature). This delivers the
    *local-network* offline case specifically — full air-gapped (zero network reachability at all)
    wheel bundling remains a distinct, unimplemented, and still-listed Phase 6 item.
  - **Deployed to production (2026-07-30, same day).** Confirmed live infrastructure differs from
    prior documentation: `192.168.89.15` is the gateway/nginx reverse proxy only — `ai-service`
    itself runs on `192.168.89.10` (container `jmadmin-ai-service-1`, project name `jmadmin`); its
    Postgres is on `192.168.89.11`. Applied migration 025 there directly (additive-only, verified no
    prior rows existed to conflict), built/pushed
    `192.168.89.12:5000/sumitomorubber_thailand/ai-service:0.1.0` (first versioned tag — previously
    only `:latest` existed), and redeployed via `deploy/deploy.ps1 -Component ai-service -Execute`
    (new `deploy/config.psd1`, gitignored, pointed at the confirmed real host/user/dir). Verified
    healthy through the real gateway (`GET https://192.168.89.15/api/ai/health`) and confirmed
    `GET https://192.168.89.15/api/ai/v1/pip/simple/` serves valid empty-index HTML in production.
  - **Follow-up (user-directed, same day): removed the 30 placeholder packages migration 018 seeded**
    (numpy, opencv-python-headless, ultralytics, shapely, etc.) from the registry — new migration
    `026_remove_seeded_package_registry_mockups.sql` (`DELETE ... WHERE name IN (...)`, the exact 30
    seeded names only, so it can never touch a real package an admin has since added under a
    different name). Applied to production: `python_package_registry` now has 0 rows, ready for the
    admin's own real package list. Tool-declared runtime packages (Camera's opencv, Model's
    ultralytics, etc.) resolve independently of this table (`ResolveRuntime`'s "Tool packages" path
    never checks the allowlist) — removing these rows only affects the admin UI list and the
    allowlist warning for user-added extra packages, not real Workflow package resolution.

- **Feature: fetch package wheels directly from PyPI (admin types a name, no manual
  download/upload) — user-directed follow-up.** `ai-service` (unlike an Edge) has real public
  internet access, so there's no reason to make the admin manually download a `.whl` to their own
  machine first.
  - **New, `ai-service`:** `packages.UseCase.FetchPackageFromPyPI(ctx, packageName, version,
    uploadedBy string) ([]*domain.PythonPackageFile, error)` — same allowlist gate as
    `UploadPackageFile`; calls PyPI's JSON API (`GET /pypi/{name}/json` for latest, or
    `/pypi/{name}/{version}/json` pinned — both shapes return the resolved version's files under a
    top-level `urls` array); filters to `packagetype == "bdist_wheel"` only (`ErrNoWheelAvailable` if
    a release only ships an `sdist` — building from source isn't something this backend attempts);
    **validates each file's URL host is exactly `files.pythonhosted.org`** before ever issuing the
    download request (the package name is already admin-curated, but this is the only place
    ai-service follows a URL sourced from an external API response, so it gets an explicit allowlist
    rather than trusting the response shape implicitly); streams each matching wheel straight into
    MinIO via `storage.S3.Upload` (existing `io.Reader`-based method — avoids buffering
    multi-hundred-MB wheels like `torch`'s fully in memory the way the manual multipart path does)
    and trusts PyPI's own reported `digests.sha256` rather than re-hashing a large stream. New route
    `POST /v1/admin/python-packages/{package_name}/fetch` (huma, JSON body `{version?}`, admin-only,
    same pattern as the other admin package routes). Frontend: the existing "Uploaded files" dialog
    gained a "Version (optional)" field + "Fetch from PyPI" button alongside the manual upload
    button.
  - **Verification:** `go build`/`go vet`/`go test ./...` clean (8 new usecase tests using a local
    `httptest.Server` swapped in for `pypiBaseURL` — no real network in tests — covering: unknown/
    not-allowed package rejected before any PyPI call; PyPI 404 → `ErrPyPIPackageNotFound`; an
    sdist-only release → `ErrNoWheelAvailable`; a file URL host other than `files.pythonhosted.org`
    rejected). `npx tsc --noEmit` clean in frontend. **Manual local end-to-end proof:** fetched the
    real `toml` package (no version → latest) against the live local stack — `toml-0.10.2-py2.py3-
    none-any.whl` downloaded with correct size/sha256 and immediately appeared correctly in
    `GET /v1/pip/simple/toml/` with a working link; separately confirmed both 404 paths (unknown
    local package name vs. a locally-registered-but-nonexistent-on-PyPI name) return distinct,
    correct error messages.

- **Fix: the frontend's Docker build hung indefinitely inside `npm ci` — found while investigating
  why frontend deployment was excluded from the production release toolkit.** Root cause was the
  opposite of the initial guess: `package-lock.json` had a mix of `registry.npmjs.org` (708 entries)
  and `registry.npmmirror.com` (300 entries) "resolved" URLs, and **the Docker build's network can
  reach `npmmirror.com` but `npmjs.org` times out** (confirmed live via a plain `node:20-alpine`
  container: `npmmirror.com` responded in ~3s, `npmjs.org` timed out at 10s) — so `npm ci` hung
  trying to reach the unreachable host for the majority of packages. Matches the deploy toolkit's own
  README note ("Docker build is being adapted to use npmmirror") — this is that adaptation.
  - **Fix:** deleted `node_modules` and `package-lock.json`, ran a clean `npm install` with the
    host's already-npmmirror-configured `~/.npmrc` in effect, producing a lockfile with all 996
    `resolved` entries consistently on `registry.npmmirror.com` (0 on `npmjs.org`). Added
    `frontend/.npmrc` (`registry=https://registry.npmmirror.com/`) to the repo so this no longer
    depends on whoever's local global npm config happens to be, and updated `frontend/Dockerfile`'s
    `dependencies` stage to `COPY package.json package-lock.json .npmrc ./` so the Docker build
    always uses it too.
  - **Re-enabled frontend in the release toolkit:** `deploy/deploy.ps1`'s `-Component all` again
    includes `frontend` (previously hardcoded to skip it); `deploy/README.md` updated to describe the
    real root cause and fix instead of the "temporarily excluded" placeholder note.
  - **Verification:** full clean reinstall didn't change dependency resolution in any way that broke
    anything — `npx tsc --noEmit` clean, `eslint .` clean (0 errors, only pre-existing warnings
    unrelated to this change), `npm run build` (production build) succeeds,
    `npx tsx --test components/workflow/definition.test.ts` 4/4 pass. **Manual proof, the actual bug
    this was about:** `docker build --target dependencies` (the `npm ci` stage alone) completed in
    42s (previously hung indefinitely, 10+ minutes with no progress); the full multi-stage build
    (`npm run build` included) completed in 77s. Also live-verified `-Component frontend`'s dry-run
    end to end (build + generated push/deploy commands) against the confirmed-real production host
    (`192.168.89.10`, see the internal-package-index entry above for how that was confirmed).
  - **Deployed to production, same day.** `-Component frontend -Execute`: built/pushed
    `192.168.89.12:5000/sumitomorubber_thailand/ai-frontend:0.1.0`, recreated container
    `jmadmin-frontend-1` on `192.168.89.10` in place. Verified via the real gateway:
    `GET https://192.168.89.15/` health-checked by the deploy script itself, and
    `GET https://192.168.89.15/index/admin/python-packages` (the page carrying this session's new
    upload/fetch-from-PyPI UI) returns `200`. `deploy/deploy.ps1 -Component all` now includes
    `frontend` again.
  - **Local dev-server casualty (self-inflicted, fixed):** the `node_modules` delete-and-reinstall
    above ran in the same `frontend/` directory the user's own `npm run dev` (port 6789) was actively
    running from, killing that process. Restarted it (`npm run dev` again, confirmed listening on
    `:6789`) — flagged directly to the user rather than silently working around it, since this could
    easily have gone unnoticed as "my dev server just stopped working."

- **`edge-agent` deployed to a real Jetson device (2026-07-30, same day), the `traffic-stop`
  project's Edge — first edge-agent deploy this session.** Built via
  `deploy/deploy.ps1 -Component edge-agent -Version 1.0.0` (`linux/arm64`, matches this codebase's
  documented edge_agent version in `platform-version.yaml`). Unlike `ai-service`/`frontend`,
  edge-agent deployment is a manual binary install (`deploy/README.md`'s own documented steps) — no
  Docker container, no automated remote step in `deploy.ps1` beyond producing the artifact + its
  sha256.
  - **Target device confirmed, not guessed:** the user first named the wrong host twice (the GPU
    worker at `192.168.89.14`, then an unconfirmed `192.168.50.1`) before landing on the real
    answer — a Jetson connected over USB. Both wrong guesses were flagged and rejected before any
    remote action was taken; the real device was found by recognizing `192.168.55.1:9090` (standard
    NVIDIA Jetson USB Device Mode subnet, port 9090 being edge-agent's own status server) from a
    `netstat` connection observed earlier in the session, then confirming it was still reachable
    (`ping`, then `Test-NetConnection` for SSH port 22) before asking for credentials.
  - **Install steps, mirroring `deploy/README.md` exactly:** confirmed `uname -m` = `aarch64` (matches
    the built artifact) and that `edge-agent.service` was an actively-running, real production
    service (systemd, 1+ day uptime, real `config.json`/`token`/`models` under
    `/var/lib/edge-agent`) before touching anything; uploaded the new binary via SFTP to `/tmp`;
    verified its sha256 remotely matched the local build output exactly; backed up the running binary
    to `/usr/local/bin/edge-agent.previous`; installed the new one; `systemctl restart edge-agent`.
  - **Security note on how this was done:** SSH/sudo password (user-provided, "admin") was only ever
    passed through paramiko's stdin pipe to remote `sudo -S -p ""` — never interpolated into a
    command string, never written to a file, never printed in any tool output.
  - **Verification:** `systemctl is-active edge-agent` → `active`; `sha256sum
    /usr/local/bin/edge-agent` on-device matches the build output; the device's own status API
    (`GET http://localhost:9090/api/status`) reports `heartbeat_ok: true`, both configured cameras
    (`cam1`, `cam2`) `status: "ok"`, and an empty event-delivery retry backlog — confirming the new
    binary is not just running but fully healthy against real cameras. Rollback path documented and
    left in place (`edge-agent.previous`) but not exercised (no failure occurred).

### 2026-07-31

- **Workflow editor replaced with a Quick Setup stepper; Canvas/React Flow editor removed
  entirely.** Following on from the Quick Setup form prototype (form-based Camera → Model → Event
  authoring reusing the existing per-tool property editors), converted `QuickSetupForm` into a
  step-by-step MUI `Stepper` (Back/Next, gated on each step's own `validate()`), and deleted the
  Canvas/React Flow editor from `WorkflowTab.tsx` completely rather than leaving it behind a mode
  toggle — the drag/drop tool palette, `<ReactFlow>` canvas, node-property Dialog, and their backing
  state/handlers are all gone. `nodes`/`edges` are now plain `useState` (no `useNodesState`/
  `useEdgesState`); `edges` stays permanently empty since neither `ResolveRuntime` nor deployment
  ever required `tool_binding` edges. `connectedToolNodes` (drives the "CONNECTED FUNCTIONS" snippet
  panel) was changed from an edge-based filter to `node.data.kind === 'tool'` directly, since edges
  no longer exist to filter by. Multi-node/custom workflows are no longer authorable through this UI
  — the fixed Camera → Model → Event shape is the only one supported now, a deliberate product
  direction change, not an oversight. Verification: `npx tsc --noEmit`, `npx eslint`, and
  `npm run build` all clean; grep swept for every deleted canvas-only identifier (`ReactFlow`,
  `rfInstance`, `propertyNodeId`, `onNodesChange`, `editorMode`, `ToggleButtonGroup`,
  `workflowNodeTypes`, `ReactFlowThemeScope`, etc.) with zero remaining references. Manual
  browser click-through not performed (no browser tool access this session) — recommended before
  relying on this in a demo.
- **Quick Setup's code generation is now backend-mediated via an internal Ollama LLM, with the
  previous deterministic template kept as an automatic fallback.** Added `ai-service`'s
  `internal/usecase/quicksetup` package: calls `POST {OLLAMA_BASE_URL}/api/generate` (model
  `qwen3.6:35b` by default, `think:false`, hard `http.Client` timeout, env-configured and disabled
  by default — `OLLAMA_BASE_URL` is empty in every environment including production until explicitly
  enabled), then validates the response against a strict hand-written line-based allowlist before
  ever returning it: every line must exactly match one of the fixed Quick Setup call shapes
  (`tools.camera.capture`, `tools.model.predict`, `tools.camera.filter_by_zone` restricted to
  caller-provided zone names, `tools.event.emit`, plus safe `len()`/dict-literal intermediate
  assignments) at the fixed node keys (`camera-1`/`model-1`/`event-output-1`); anything else —
  imports, `exec`/`eval`/`open`/`subprocess`, wrong node keys, keyword-argument calls, extra
  statements — causes the whole response to be rejected, never partially trusted. New endpoint `POST
  /v1/projects/{project_key}/workflows/{workflow_key}/quick-setup/generate-code` (project/workflow
  auth via the existing `resolveWorkflow` pattern); on `ErrNotConfigured`/`ErrInvalidGeneration`
  returns 503 so the frontend recognizes it as "silently fall back," not a user-facing error. Frontend
  (`WorkflowTab.tsx`) debounces (800ms) on zone changes, calls the new endpoint, and falls back to the
  unchanged local `generateQuickSetupCode` template on any failure — a small caption ("Generated by
  AI" / "Generated locally") next to the notebook header is the only visible signal, no alert/dialog
  interrupts the user. Verification: `go build`/`go vet`/`go test ./...` pass, including new usecase
  tests covering the happy path and adversarial inputs (import, exec, open, subprocess, wrong node
  key, unknown function, backtick shell-out, semicolon chaining, dunder access, dict-literal function
  injection); frontend `tsc`/`eslint`/`npm run build` clean. Live-verified directly against the real
  `192.168.89.14:11434` server (not mocked) across 20 consecutive requests with 0 failures after
  tightening the prompt with an explicit positional-argument example — an earlier looser prompt had a
  ~13% rejection rate (2/15), both legitimate: one keyword-argument style deviation and one real
  model mistake (passed `model-1` instead of `camera-1` to `filter_by_zone`), both correctly caught by
  the validator rather than silently accepted. **Known limitation:** full docker-compose local-stack
  click-through (open a workflow, watch the caption switch between AI/local, Validate the result) was
  not performed this session — only the backend usecase was verified against the real Ollama server
  directly; `OLLAMA_BASE_URL` remains unset in every deployed environment.
- **Quick Setup gained a dedicated fourth "Generate Code" step and one new LLM-expressible
  capability: a numeric threshold gate before the final emit.** `QuickSetupForm`'s stepper is now
  Camera → Model → Event → Generate Code; the last step holds an optional "Extra logic" free-text
  field (200 chars, sanitized) and points at the existing Python Notebook panel for the result and
  manual edits — it does not duplicate a code view inside the stepper. The backend's allowlist
  validator (`quicksetup.validateGeneratedCode`) changed from independent per-line matching to a
  small stateful line-walker so it can accept exactly one new safe shape: `if <ident> <op> <number>:`
  immediately before the final `tools.event.emit`, where `<ident>` must have been assigned via a
  prior `len(...)` line in the same response, the if-block must be the last thing in the script, and
  there must be exactly one `emit` call total (unconditional or guarded, never both/neither) —
  anything else (wrong indentation, non-emit body, multiple if-blocks, unassigned condition) is
  rejected the same fail-closed way as every other case. First supported use case is threshold-based
  alerting on top of the existing zone-detection pipeline (Camera step's configured zone +
  `filter_by_zone`, unchanged). Verification: new Go unit tests for the threshold happy path
  (alone and combined with a zone filter) and its adversarial cases (if-block wrapping `exec`
  instead of emit, missing indentation, trailing code after the block, two if-blocks, unassigned
  condition variable, two/zero emit calls), plus a `sanitizeExtraLogic` test; `go build`/`go vet`/
  `go test ./...` and frontend `tsc`/`eslint`/`npm run build` all clean. Live-verified against the
  real `192.168.89.14:11434` server: 0/20 failures across threshold-alone and threshold+zone
  requests; a separate check with a request outside the supported grammar (a time-of-day condition)
  confirmed the intended fail-safe behavior — the model self-downgraded to the unconditional
  pipeline most of the time, and the few times it didn't, the validator correctly rejected the
  attempt rather than passing anything malformed through. **Known limitation:** same as above — no
  browser click-through this session, and only one new capability (numeric threshold) is supported;
  broader "extra logic" phrasing (elif, multiple conditions, string/time-based matching) remains out
  of scope for a later increment.
- **Python Notebook panel moved into the Quick Setup stepper's "Generate Code" step; the separate
  right-hand column is gone.** `WorkflowTab.tsx`'s two-column grid (Quick Setup form | Notebook) was
  collapsed to a single column — the entire Notebook panel (header, code block list, CodeEditor)
  is now passed into `QuickSetupForm` as a `notebookPanel` render-prop and rendered only inside the
  Generate Code step, below the "Extra logic" field. All owning state/handlers (`blocks`,
  `activeBlockId`, `connectedToolNodes`, `insertToolFunction`, etc.) stayed in `WorkflowTab.tsx`
  unchanged — only where the JSX renders moved, not who owns it. CONNECTED FUNCTIONS (the manual
  snippet-insert buttons) is now a collapsed-by-default disclosure (starts closed, header shows a
  count and toggles open on click) rather than always-expanded, to fit the narrower single-column
  step layout — insertion behavior itself is unchanged. Verification: `npx tsc --noEmit`, `npx
  eslint`, `npm run build` all clean, plus a real Playwright e2e pass (see below) confirming the
  collapsed CONNECTED FUNCTIONS toggle and relocated Notebook panel both render and behave correctly.
- **Playwright e2e smoke test performed against real production (`192.168.89.15`), project
  `traffic-stop` / workflow `work-test-1`** — the first actual browser verification of this session's
  UI work (Canvas removal, stepper, Ollama wiring, Notebook relocation). Logged in, stepped through
  all four Quick Setup steps with live data (real bound Edge/camera, model config, event schema),
  confirmed the Generate Code step and its relocated Notebook panel render correctly, confirmed
  CONNECTED FUNCTIONS collapses/expands correctly, and confirmed the LLM-call failure path: since
  production `ai-service` does not yet have the `quick-setup/generate-code` route deployed, the
  request 404s and the UI correctly falls back to the local template with a "Generated locally"
  caption and no user-facing error — validating the fail-safe design end to end, not just in unit
  tests. No console `pageerror`s at any point. Local-only tooling note: the dev machine's
  `HTTP_PROXY`/`HTTPS_PROXY` intercept `localhost` and internal-IP traffic, and the internal gateway
  serves a self-signed cert — Playwright needed `--no-proxy-server --ignore-certificate-errors` and
  the proxy env vars stripped from the Python process before launching Chromium for any of this to
  reach either the dev server or `192.168.89.15`.
- **Quick Setup code generation changed from automatic (debounced on every zone/extra-logic edit) to
  a manual "Generate Code" button**, based on direct user feedback after the above e2e pass: automatic
  regeneration would silently overwrite any hand-editing done in the Notebook panel, which defeats
  the point of showing an editable code block at all. `WorkflowTab.tsx`'s debounced `useEffect` was
  replaced with `generateQuickSetupCodeNow`, a plain callback invoked only by the new button (added
  to `QuickSetupForm`'s Generate Code step, with a loading state and the existing "Generated by AI" /
  "Generated locally" caption unchanged). Verification: `tsc`/`eslint`/`npm run build` clean, plus a
  second Playwright pass confirming the button is idle (no caption) until clicked, and that clicking
  it does trigger a real request (observed via the same expected 404→fallback path, with "Unsaved"
  and "Generated locally" appearing only after the click, not before or automatically).
- **Generate Code step's "Next" button replaced with "Save Draft"**, since it is the stepper's last
  step and Next was always disabled there (dead button, confusing UX per user feedback). `QuickSetupForm`
  now takes `onSaveDraft`/`saving`/`dirty` props (wired to `WorkflowTab.tsx`'s existing `saveDraft`)
  and swaps in a Save Draft button (disabled unless dirty, same enablement rule as the top toolbar's
  own Save Draft button) whenever `isGenerateStep` is true; every other step keeps the normal Next
  button, now simplified to `disabled={!activeValidation.valid}` since the last-step case is handled
  separately. Verification: `tsc`/`eslint`/`npm run build` clean, plus a Playwright pass confirming
  the button appears in place of Next, is disabled while clean, becomes enabled after a change
  (clicking Generate Code), and a real click against production successfully saves and clears both
  the button's disabled state and the header's "Unsaved" badge.
- **Live WebSocket deployment/install status added, with real per-package install progress** —
  modeled on model training's WebSocket pattern, per explicit user choice of "pure WS, no REST
  polling fallback" after being told training-progress WS was previously found unreliable at high
  event rates and now relies on polling as its real source of truth (this feature's event rate —
  one per installed package, over real seconds — is fundamentally different from per-batch training
  updates, so the same failure mode is not expected, but this is an accepted trade-off, not a
  guarantee, and was not proven under real multi-minute install timing this session).
  - **`edge-agent`** (`runtime_manager.go`): pip install now runs through a new
    `runCommandStreaming` (stdout/stderr streamed line-by-line via an `io.Pipe`+`bufio.Scanner`,
    same error-output-capture behavior as `runCommand`), scanning for pip's own `Collecting <name>`
    lines to report `"installing package N/total: name"` at each step, scaled into the existing
    30–85% band — the previous single static `"installing locked packages"` milestone. No wire
    format change: the richer text rides in the existing free-text `Message` field.
  - **`ai-service`**: new `hub.JobHub` instance (`deployStatusHub`, reusing the existing generic
    pub/sub type from `internal/hub/job_hub.go` — not the unrelated `hub.DeploymentHub` edge-wake
    signal) wired into `WorkflowHandler`. New `GET /v1/deployments/{deployment_id}/stream` (raw chi,
    same auth pattern as `/v1/jobs/{id}/stream` — any `/stream`-suffixed path is already exempted by
    the global Auth middleware and validated via `?token=`). `edgeReportDeploymentStatus` and the
    three `edgeInstallProgress/Complete/Failed` handlers now publish to this hub alongside their
    existing DB writes; since a runtime install is keyed by `(runtime, edge)` and can be shared by
    several deployments with identical locked packages, a new repository method
    `ListDeploymentIDsByEdgeAndRuntime` (join `workflow_deployments`→`workflow_versions`→
    `workflow_runtimes`) resolves which deployment(s) to fan an install event out to. Added
    `InstallProgress`/`InstallMessage` fields to `domain.WorkflowDeployment` (columns already
    existed in the DB, just weren't exposed) so a client connecting mid-install gets a real snapshot
    instead of a blank state.
  - **`frontend`**: new `lib/deploymentStatusStream.ts` (mirrors `jobProgressStream.ts` exactly).
    `WorkflowDeployDialog` now switches from the deploy form to a live 3-step status view (Queued →
    Deploying → Ready, with the live per-package message shown under "Deploying") once
    `createDeployment` returns an ID, replacing the previous one-shot "queued" toast; the dialog now
    closes only via an explicit Close button. No new deployments list/history page — still Phase 9,
    still ⬜.
  - Verification: `go build`/`go vet`/`go test ./...` clean in both `edge-agent` and `ai-service`
    (new tests: edge-agent's package counter, `Collecting`-line regex, and `runCommandStreaming`
    against real `sh` subprocesses; ai-service's `ListDeploymentIDsByEdgeAndRuntime` fan-out
    correlation, including same-runtime/different-edge and different-runtime/same-edge exclusion
    cases); frontend `tsc`/`eslint`/`npm run build` clean. **Not live-verified end to end this
    session** — the plan's own verification step 4 (deploy to the real Jetson and watch real
    per-package messages) was not performed: this code is not deployed to any real environment yet
    (backend/edge-agent changes exist only locally), and the Jetson's own unrelated blocker
    (`torchvision` wheel sourcing, see the 2026-07-30 entries) is still open. This is the most
    important remaining verification gap for this feature — unit tests cover the logic in isolation,
    not real pip output parsing or real WebSocket timing under a multi-minute install.

### 2026-08-28

- **Central admin-owned Edge Registry implemented (Phase 10).** Edge hardware is no longer created,
  token-rotated, or deleted by project users. Migration `033_central_edge_registry.sql` makes the
  existing project binding optional, preserves current assignments, changes project deletion to
  unassign rather than delete hardware, and adds assignment actor/time, Edge model, globally unique
  active serial number, and `active|disabled` API-access state. New admin-only endpoints register,
  assign/unassign, rotate tokens, enable/disable access, and delete registry records. Device
  self-registration was removed; disabled device tokens are rejected immediately. Reassignment and
  unassignment fail with 409 while an active deployment exists. The frontend now has an admin-only
  `Edge Registry` page for inventory, assignment, access control, token rotation, and deletion; the
  Project Edge tab is monitoring-only with an admin-assignment empty state. The admin fleet response
  was also changed to a redacted camera DTO so RTSP URLs/credentials never reach the browser. Initial scope deliberately
  supports one project per Edge at a time to preserve deployment/event isolation. Verification:
  AI Service `go test ./...`, `go vet ./...`, and `go build ./...` pass; frontend TypeScript typecheck,
  ESLint (0 errors; existing warning baseline plus no remaining Edge-tab dead-code warnings), and
  optimized production build pass, including static generation of `/index/admin/edge-registry`.
  Production deployment completed on 2026-08-28 as immutable version
  `1.10.3-edge-registry`: database backup
  `/home/jmadmin/backups/ai_db_pre_033_2026-08-28.dump` was created before migration 033, the
  migration applied successfully in one transaction, and post-migration checks confirmed nullable
  project assignment, all six registry/access columns, both new indexes, and preservation of the two
  existing assigned Edges. AI Service and frontend containers were recreated with the new version;
  health, admin route protection, OpenAPI registry routes, and the public admin page were smoke-tested
  successfully. The registry returned HTTP 503 while pushing blobs, so images were securely copied
  and loaded directly on their target hosts; publishing this version to the registry remains an
  infrastructure follow-up. Real-device access-disable behavior remains untested because disabling a
  live production Edge solely for a smoke test would interrupt its API access.

### 2026-08-31

- **GigE / MVS camera configuration slice on the Edge Agent (Phase 7 follow-up).** The Edge status
  web app can now add a directly-connected GigE Vision (Hikrobot MVS) camera alongside RTSP
  streams, all behind the existing local Basic Auth boundary. Delivered: on-demand broadcast
  discovery (`GET /api/gige/discover`) that shells out to the vendor Python binding rather than
  linking the proprietary SDK into the Go binary; `POST /api/gige/read` to read live
  exposure/gain/frame-rate/pixel-format/ROI/flip off the camera; `POST /api/gige/apply` (with a
  `reset` mode) to push the saved image controls or restore camera defaults; and a
  `GET /api/gige/preview` MJPEG stream sourced directly from the MVS grab loop. `CameraConfig`
  gained `source_type` (`rtsp` | `gige_mvs`) and a Edge-local `gige` block (identity + image
  controls); `validateCameraConfigs` enforces a unique key plus a discovered serial/IP for GigE
  entries and runs on every config save. The sensor ROI is authored visually: the operator drags
  a rectangle on the live preview (`crop_x/y/w/h` stored normalized in [0,1]) and the Edge
  resolves it against the camera's `WidthMax/HeightMax` and alignment increment at apply time, so
  the crop stays correct across sensor resolutions; a **Full frame** action clears it. GigE ROI is
  hardware-rectangular only — non-rectangular / tilted regions remain a workflow-zone concern.
  `POST /api/gige/read` also returns `width_max/height_max` for the crop tool's pixel readout.

- **GigE / MVS moved to a native runtime (no Python outside `python_tools/`).** The initial slice
  shelled out to `python3 -c "<embedded MVS script>"` per operation; each spawn opened the camera
  `MV_ACCESS_Exclusive`, so a live preview process racing an Apply produced `MV_E_ACCESS_DENIED`
  (`0x80000203`) with no single owner of the handle. Per team decision, MVS integration is now
  entirely in the existing `ai-edge-ingest-manager` (C++, `deepstream-runtime/`):
  - **CMake** links `libMvCameraControl` behind a soft `HAVE_MVS` guard (found under `/opt/MVS`);
    a machine without the SDK still compiles and the `mvs_*` ops answer "MVS SDK not built in".
  - **One worker thread owns the camera.** New NDJSON ops `mvs_discover` / `mvs_read` /
    `mvs_apply` (reply `{"type":"mvs_result","request_id",...}`); the same worker runs the preview
    grab loop, so only one `MV_CC_OpenDevice(MV_ACCESS_Exclusive)` is ever in flight and the race
    is gone by construction. `mvs_apply`/`mvs_read` while a preview holds the camera are rejected
    immediately with "stop Live preview first".
  - **Live preview is WebRTC.** `handle_start_preview` gained a `source_kind:"mvs"` branch that
    builds a standalone `appsrc → videoconvert → x264enc → rtph264pay → webrtcbin` leg fed by the
    grab thread (`MV_CC_ConvertPixelType` → BGR → `gst_app_src_push_buffer`); SDP/ICE are relayed
    by the Agent over `/api/gige/preview/events` (SSE) + `/answer` + `/ice` + `/stop`, media goes
    Edge→browser directly. The status-UI preview element is now `<video>` + `RTCPeerConnection`
    (crop `<canvas>` overlays it unchanged).
  - Go: `gige_discovery.go` + Python preview deleted; `IngestManager` gained request/response
    correlation and `MVSDiscover` / `MVSRead` / `MVSApply` / `StartMVSPreview`; `server.go`
    handlers call the runtime and return 503 when `SINGLE_INGEST_V2` is off (GigE now requires it).
  - Verification: `edge-agent` `go build`/`go vet`/`go test` pass; `ai-edge-ingest-manager` builds
    clean (`-Wall -Wextra -Wpedantic`) on the GigE Jetson `192.168.98.246`. On-device end-to-end:
    Scan / Read (with `width_max`) / draw-crop + Apply (no `0x80000203`) / Full frame / Reset all
    verified. WebRTC preview verified: <pending user confirmation on device>.
  - **Known limitation (unchanged):** GigE identity is configurable but still **not in the data
    plane** — `injectEdgeCameraURLs` / `desiredIngestCameras` / single-ingest / evidence are
    RTSP-only, so a published Workflow referencing a GigE camera key still fails. The MVS→single-
    ingest bridge (reusing the standalone preview `appsrc` front-end as a real `CameraSource`)
    remains the next step. MVS SDK is installed manually at `/opt/MVS`; bundling it into
    `install-jetson-edge-remote.sh` is a follow-up before this ships to a fresh Edge.
    Operator troubleshooting checklist: `edge-agent/GIGE_CAMERA_CHECKPOINT.md`.

### 2026-09-04

- **Regression sweep on the `feat/workflow-sessions-phase8` hardening round.** Fixed defects that
  would silently break flows that worked before this branch, found in code review. Versions bumped:
  `platform_version` 0.1.0→0.1.1, `ai_service` →0.1.1, `edge_agent` →1.0.1 (agent const 1.9.13→1.9.14).
  - **`completeJob` force-failed every non-detect training job.** The worker completion endpoint
    routed `train_verify` / `infer_test` success reports into the detect class-metadata gate,
    marking them failed and discarding artifacts. They now complete without a ModelVersion, like
    `predict`. (`ai-service/internal/handler/http/worker_handler.go`)
  - **Deployment creation 422'd on the pre-existing model/workflow inventory.** `validateDeploymentModels`
    required `output_metadata.class_names` on every referenced model version — every model trained
    before that field existed has an empty blob, so creating / scaling / rolling back a deployment
    of a previously-working published workflow failed with no backfill path. Metadata validation at
    deploy time is now lenient (empty blob tolerated; malformed/duplicate class names still
    rejected); the strict form stays on the fresh-training and import paths. The Edge-side
    `validateModelArtifactContract` was softened to match so a permitted deploy does not then fail
    on download. (`worker_handler.go`, `workflow_handler.go`, `edge-agent/deployment_model.go`)
  - **Deployment creation re-ran full graph validation against the current rule set.** A workflow
    version published when `unconnected_tool` was only a warning for deepstream became undeployable
    after that rule was promoted to an error — published versions are immutable, so there was no
    recovery. Deploy no longer re-gates on `validateWorkflowGraph`; the version was already
    validated at publish. Logs a warning for visibility. Deploy-specific checks (camera target,
    model availability) still hard-fail. (`workflow_handler.go`)
  - **Owner-count guard miscounted after a JOIN change.** `ListMembers` became an INNER JOIN on
    `users`, so a member whose user row was deactivated/deleted vanished from the list that
    `UpdateMemberRole` / `RemoveMember` iterate to enforce "retain at least one owner" — it could
    wrongly block or wrongly allow removing the last owner. Both guards now count owners with a
    dedicated `CountOwners` SQL query independent of the join.
    (`postgres_project.go`, `repository/interfaces.go`, `usecase/project/usecase.go`)
  - **Metadata-logic validator lost its unbounded-loop guard.** Removing the blanket `"for "` ban
    let `for _ in [0]*10**9:` / `for b in bytes(10**9)` / large comprehensions through into the
    DeepStream metadata callback. Re-added targeted denials (`**`, `]*`, `] *`, `*[`, `* [`,
    `bytes(`, `bytearray(`) so bounded aggregation over event lists still works but the sequence
    builders that sidestep the loop-source guard do not. (`usecase/quicksetup/logic.go`)
  - **Verification:** `go build ./...`, `go vet ./...`, `go test ./...` pass in both `ai-service`
    and `edge-agent`.

- **Regression sweep round 2 — DeepStream runtime event-volume defects.** Versions bumped again:
  `platform_version` →0.1.2, `edge_agent` →1.0.2 (agent const 1.9.14→1.9.15). `ai-service`
  untouched this round.
  - **Model-only deepstream workflows flooded the spool with schema-invalid events.**
    `emit_primary_metadata` / `emit_pose_metadata` push a per-frame metadata line (~5 Hz) for user
    logic to aggregate. With no `python_main` node the fallback logic was
    `return {"payload": event}`, so every one of those frames spooled as an Event that fails the
    published output schema → ai-service 422 → Edge retries 422 as transient → spool grows
    ~5 files/sec/camera unbounded. The no-`python_main` fallback now drops frames with no
    `transition` field (real zone transitions still pass through unchanged).
    (`edge-agent/deepstream_launch.go` + `python_metadata_filter_test.go`)
  - **Zone occupancy latched when a track was lost inside a zone.** `branch_zone_probe` only emits
    `transition:"exited"` for a track still present and measured outside the polygon; a track that
    goes stale while `inside==true` (occlusion / left frame / dropped track id) was erased by the
    stale sweep with no exit, so `trigger_mode:"occupancy"` logic that pairs entered/exited by
    `track_id` never released the slot and an NG threshold latched forever. The stale sweep now
    emits a synthetic `exited` (bbox/class zeroed, track_id+zone+camera carried) before erasing an
    `inside` track. (`edge-agent/deepstream-runtime/src/ingest_manager.cpp` —
    `emit_zone_exit_for_lost_track`)
  - **Native runtime NOT compiled here** (no CUDA/DeepStream/CMake toolchain on this machine). The
    C++ change follows `emit_zone_event`'s existing shape and adds no new deref, but **must be
    built on the Jetson / CI before release.** Go side: `go build`, `go vet`, `go test ./...` pass;
    new `TestNoPythonMainFallbackDropsMetadataFrames` passes.
  - **Deliberately not changed — needs a product decision:** `branch_zone_probe` dropping the
    `class_id == 0` filter. That filter was a documented traffic-demo assumption and wrong for
    custom multi-class models, so "all classes" is the correct default — but it silently multiplies
    event/evidence volume for multi-class workflows already deployed. The real fix is a per-zone
    class allowlist (frontend → workflow def → manifest → native), a feature, not a patch. Ship as
    a noted behavior change; track the class filter separately.

- **Regression sweep round 3 — TLS downgrade + committed secrets.** Versions: `platform_version`
  →0.1.3, `edge_agent` →1.0.3 (agent const 1.9.15→1.9.16).
  - **`tools.http.post` urllib fallback silently disabled TLS verification.** On
    `CERTIFICATE_VERIFY_FAILED` it retried with `ssl._create_unverified_context()` with no signal,
    so any POST (including to operator-configured external URLs) became MITM-open and invisible.
    Now the unverified retry requires an explicit per-Edge opt-in `AI_HTTP_TOOL_ALLOW_INSECURE_TLS=1`
    and logs a loud warning on every use; without it the cert failure raises with remediation text.
    (`edge-agent/python_tools/tools.py` + new `test_tools_http.py`, `python3 -m pytest -q` 27 passed)
  - **`SESSION_CHECKPOINT_2026-08-26.md` committed internal topology, the Kepware IoT Gateway
    endpoint (`https://10.88.54.2:39320`, auth disabled), a live PLC tag address
    (`BB_006.167.D5553`) and its write payload.** File removed (`git rm`); `.gitignore` now blocks
    `SESSION_CHECKPOINT_*.md` / `*_CHECKPOINT_*.md` / `CHECKPOINT_*.md`. The commit that added it
    (`ed7454c`) is local-only / unpushed, so a `filter-repo`/rebase purge from history is still
    possible and is the stronger fix — **operator decision** before this branch is pushed.

- **Regression sweep round 4 — remaining review items cleared.** Versions: `platform_version`
  →0.1.4, `edge_agent` →1.0.4 (agent const 1.9.16→1.9.17), `frontend` →0.1.1. All Go + Python +
  tsc checks pass; the C++ diagnostic-block removal still needs a Jetson/CI build.
  - **Device self-registration is gone from the Edge side too.** `ai-service` deleted
    `POST /v1/edge/register` (deliberate — registration is admin-driven, tokens pasted via the
    console's existing "API Token" field / `POST /api/token`). `client.Register` now turns the 404
    into an actionable error ("an administrator must register this Edge…"), the boot log points at
    the token-paste UI, and the dead "Register with Server" button + `doRegister()` + its CSS were
    removed from the console. The `POST /api/register` handler stays as a clear-error stub.
    (`edge-agent/client.go`, `main.go`, `server.go`)
  - **`EVENT_SPOOL_MAX_BYTES` default mismatch.** `config.go` defaulted 512 MiB, `tools.py` 256
    MiB, so `tools.event.emit` rejected space the Go disk-guardian had freed. Both are 512 MiB now,
    with a comment on each pinning them together. The guardian also removes the `.event-quota.json`
    sidecar after pruning spool files so the next emit rescans immediately instead of waiting out
    the 2 s incremental-quota window. (`config.go`, `event_spool.go`, `disk_guardian.go`,
    `python_tools/tools.py`)
  - **`StartMVSPreviewMode` leaked the preview refcount** on `sendControl` failure — it passed `""`
    to `releasePreview`, which only decrements for a non-empty key, pinning the camera in shared
    ingest. Now passes the real `cameraKey` like every other failure path. (`ingest_manager.go`)
  - **`setGigELive` rewrote the whole config to eMMC + hot-reloaded on every slider `input`.** The
    live path now does only the transient `/api/gige/apply`; the settled value is persisted once by
    a new `persistGigE` bound to the slider's `change` event. (`server.go`)
  - **Committed per-frame diagnostic block removed** from `emit_preview_overlays` — it took a
    static mutex on the streaming thread every frame just to log at ~1 Hz. (`ingest_manager.cpp` —
    needs Jetson/CI build)
  - **Install script aborted a healthy upgrade** when an older `edge-agent.env` lacked
    `WEB_USERNAME`/`WEB_PASSWORD` (health check ran as `:` auth → 401 → `fail`). Now: authenticated
    check when both are present; otherwise a warning + an unauthenticated liveness check that
    accepts 200 or 401 as "server up". (`deploy/install-jetson-edge-remote.sh`)
  - **`ProjectMembersTab.tsx` now uses a typed API module.** New `lib/projectMembersApi.ts` owns
    the paths (with `encodeURIComponent` on `projectKey` and `user_id`), methods, DTOs, envelope
    unwrapping, and error conversion (`ProjectMembersApiError`); the component lost its duplicated
    `ProjectMember` DTO, inline `aiFetch`, and in-component `readError`.

- **Still open — needs a decision, not a patch:**
  - **Per-zone class allowlist** (finding #6). `branch_zone_probe` correctly evaluates all classes
    now (the old `class_id == 0` filter was wrong for custom models) but that multiplies
    event/evidence volume for already-deployed multi-class workflows. The real fix is an author-set
    class filter on the zone — frontend → workflow def → manifest → native — which is a feature.
  - **`fail_evidence` recovery gap.** A transient splitmuxsink fault clears `source.evidence_dir`
    and video/crop evidence stays off until the Agent restarts. The native reconcile path can
    already re-adopt a re-supplied `evidence_dir`, but the Go supervisor never re-sends
    `add_camera` unless its own desired state changed, and the native side only logs the failure
    (no structured status for Go to react to). Closing it needs an NDJSON status + supervisor
    handling — the same gap Phase 6 tracks for branches.
  - **C++ runtime changes across rounds 2–4 are unbuilt here** (no CUDA/DeepStream/CMake). Must be
    compiled on the Jetson / CI before this branch is released.

---

## 11. Plan Maintenance

### 2026-09-14

- **Worker training checkpoint recovery.** The pinned Ultralytics base image already contains
  `yolo26n.pt`; the Worker Dockerfile now copies it into the exact package path used by
  `train_detect`, and heartbeat discovery checks that model directory. Added heartbeat tests and
  documented that other `yolo26` sizes still require their own checkpoint. Verification: all 18
  Worker tests pass; Docker image build passes; YOLO loads the bundled 5,544,453-byte checkpoint
  with container networking disabled. Registry push returned 503, so the immutable archive was
  transferred over verified SSH and loaded after a matching SHA-256 check. Production Compose now
  runs `1.10.17-yolo26n-bundled`; the container is running and heartbeat discovery reports the
  bundled model. A real GPU training job remains pending. Worker component version advances to
  `1.10.17-yolo26n-bundled` (`platform_version` `0.1.14`).

### 2026-09-10

- **Version source reconciliation (Phase 11; HARD-04).** Deployment now reads component versions
  from `platform-version.yaml`, injects AI Service/Edge versions with linker flags and Worker/
  frontend versions with build args, and retains `-Version` as an explicit compatibility override.
  CI checks the wiring and frontend package match. Manifest-version Docker builds, Edge ARM64 build,
  and deployment dry-run pass; new release artifact hashes remain pending.

- **Migration tracking source remediation (Phase 11; OPS-02).** Added an immutable-image migration
  command that applies lexical SQL files transactionally, tracks full filenames and SHA-256 values,
  serializes concurrent runs with an advisory lock, and supports a guarded one-time baseline for a
  verified existing schema. CI now uses the runner. Production inspection found migration 030
  missing while later schema was present, so forward migration 035 repairs the absent definition
  column. All 37 migrations apply from an empty database. Production was backed up, baselined
  through 034, repaired by 035, and verified with an idempotent normal rerun; AI Service
  `1.10.14-migration-runner` is healthy.

- **High QC source remediation (Phase 11; HARD-01).** Confirmed the separate legacy training service
  and its frontend-facing gateway routes are retired. Removed the unauthenticated hardcoded HTTP
  auto-label client from the legacy Training page and redirected legacy Store Model requests to
  Project selection. Supported project-scoped training, model, and auto-label flows continue through
  authenticated AI Service APIs. Frontend validation passes; immutable production frontend
  `1.10.15-hard01` is healthy and the HTTPS gateway redirect is verified.

- **High QC source remediation (Phase 11; SEC-08).** Added endpoint-specific hard request caps to
  every AI Service multipart path, bounded parser memory at 8 MB, removed multipart temporary files,
  and streamed model artifact/pretrained/video uploads into MinIO. Preserved the 2 GB ZIP/video
  contract and reduced the frontend's generic 8 GB body settings to 2 GB. Deployed provider-first
  as immutable AI Service/frontend `1.10.13-upload-limits`; health, gateway, and production 413
  smoke checks pass.

- **High QC verification/hardening (Phase 11; SEC-10).** Repository inspection corrected the audit:
  global JWT middleware already rejects unauthenticated `/v1/python-packages`, and the handler only
  searches the curated in-memory allowlist rather than PyPI. Added explicit Huma `requireAuth` to
  match sibling operations and a route-specific regression test. Deployed with SEC-07 in immutable
  `1.10.12-front-door`; anonymous search returns 401.
- **High QC source remediation (Phase 11; SEC-07).** Replaced global URL-suffix JWT bypasses with
  exact matching for registered `POST /v1/jobs/{jobID}/progress|artifacts|complete` callbacks.
  Nested routes, wrong methods, and extra segments remain protected; tests pass. Deployed in
  immutable `1.10.12-front-door`; production probes reached the intended auth layers.
- **High QC source remediation (Phase 11; SEC-06).** AI Service now parses one explicit
  `BROWSER_ALLOWED_ORIGINS` setting at startup and uses it for both HTTP CORS and job/deployment
  WebSocket upgrades. Unknown browser origins receive 403, service requests without Origin remain
  compatible, and the unused `auth_token` cookie fallback is removed. Go tests pass; production
  runs immutable `1.10.11-origin-policy` and passed origin/service smoke tests.
- **High QC source remediation (Phase 11; SEC-05).** Replaced access JWTs in WebSocket URLs with
  cryptographically random 30-second tickets issued through an authenticated endpoint, bound to a
  recognized job/deployment stream path, and consumed once. Both frontend clients acquire a new
  ticket for every connection or reconnect. Backend tests and frontend build pass; deployed
  provider-first as immutable `1.10.10-auth-hardening` AI Service/frontend images.
- **High QC source remediation (Phase 11; SEC-04).** Added bounded one-minute authentication
  throttles per remote IP and normalized employee ID, persistent progressive account lockout after
  failed passwords, and a 12-character minimum enforced by both Huma schemas and the auth use case.
  Successful login clears the failure state. Migration 034 adds the lockout fields and index. The
  existing reset-password repository path now persists the new hash. Source validation passes; the
  migration is deployed after a verified logical backup; the compatible AI Service image is deployed.
  Next audit item: SEC-06.
- **Critical QC source remediation (Phase 11; SEC-01, SEC-02, SEC-03 plus HARD-06 dependency).**
  AI Service now fails before external connections when JWT, service, database, or S3 secrets are
  absent, placeholders, or (for JWT) shorter than 32 bytes; the destructive Event purge command no
  longer carries credential fallbacks. MinIO provisioning explicitly removes anonymous policy,
  production Compose does not publish its ports, and API consumers receive one-hour signed URLs
  after the existing project/device/service authorization checks. Predict-video results retain the
  existing URL response field but persist only an owned object key so authorized reads refresh the
  signature. The unauthenticated PEP 503 index remains compatible with pip and signs only curated
  `packages/` objects. Worker job modules now honor `TLS_VERIFY`/`TLS_CA_BUNDLE`; CI and tests reject
  literal TLS bypasses. Edge model sync no longer logs signed URLs or repeats them in transport
  errors. Verification: AI Service `go test ./...`, `go vet ./...`, `go build ./...`; Edge Agent
  `go test ./...`, `go vet ./...`, `go build ./...`; Edge Python tools 27 passed; Worker 16 tests
  plus 35 subtests passed; Compose security tests passed; disposable MinIO proved anonymous 403,
  signed 200, tampered 403, expired 403; local HTTPS proved untrusted TLS sends no service token and
  the configured CA succeeds. Production AI Service and Worker images were deployed as
  `1.10.9-critical-qc` in provider-before-consumer order after host backups. JWT/service/S3
  credentials were rotated; Worker registration and heartbeat pass with the internal Root CA;
  anonymous object access returns 403; and a signed package download returns 200. Registry push
  returned 503, so checksum-verified image archives were loaded on the target hosts. The follow-up
  added the trusted `ai.dxfa.srt` HTTPS bucket route, changed `S3_PUBLIC_URL`, rotated the database
  credential after a compressed logical backup, and verified application health, a DB read/write
  rollback probe, Edge signed download, browser certificate trust, anonymous 403, and signed 200.
  `SEC-01` through `SEC-03` are operationally closed.
  Release version identifiers remain intentionally unchanged because HARD-04's contradictory version
  scheme must be reconciled as its own ticket before declaring a release.

### 2026-09-14 (Live AI Monitor overlay reconciliation)

- Fixed stale detection boxes in the legacy Live AI Monitor when tracking is disabled. Detection
  SVG nodes now use the overlay frame number and per-frame position instead of the non-unique
  track/class pair, so an empty subsequent frame removes every previous box. Dense-label placement
  remains follow-up work. Verification: `npx tsc --noEmit` and `npm run build` pass. Frontend
  `1.10.16-overlay-fix` is deployed and healthy; direct and gateway HTTP smoke checks return 200.
  The registry returned 503, so deployment used a checksum-verified image archive fallback.

### 2026-09-14 (Orin NX Edge Agent and MVS installation)

- Installed the repository MVS ARM64 package on Jetson (now `192.168.98.245`), compiled the `1.9.18`
  native runtime on-device with `HAVE_MVS`, and installed checksum-verified Edge Agent `1.9.18` plus
  the native binaries under `/usr/local`. Previous binaries were retained as timestamped backups.
  Post-cutover checks show `edge-agent` and `MvLogServer` active, zero Edge Agent restarts,
  `libMvCameraControl` resolved from `/opt/MVS`, and `nvv4l2h264enc` available. Temporary upload and
  build files were removed. The device's saved `server_url` still pointed at the previous gateway;
  updated it and the fallback `SERVER_URL` to `https://192.168.100.9/api/ai`, preserving keys and
  tokens. After the device moved to `192.168.98.245`, its new gateway route reached `192.168.100.9`
  and TCP/443 passed; the service remains active with zero restarts, and both configured camera
  pipelines were observed streaming. No recent heartbeat error appeared in the last journal check,
  but central heartbeat visibility is not yet independently confirmed. Verify it and live
  GigE/WebRTC/GPU operation; the SDK package remains outside the generated Jetson install bundle.
- Updated the Edge Agent `:9090` settings UI to retain only Connection, Camera setup, and API Token.
  Local config saves now preserve registry-owned project/Edge identity fields even if a client sends
  altered values. `go test ./...`, `go vet ./...`, and `go build ./...` pass. This source update has
  not yet been built into a Jetson artifact or deployed to `192.168.98.245`.

After each verified task: (1) update the phase Status + move items Done→/Next; (2) update the §1
dashboard row; (3) add a dated §10 Change Log line with verification; (4) note limitations/follow-ups;
(5) bump **Last updated**; (6) preserve superseded decisions rather than deleting them. See `rule.md`.

### 2026-09-14 (Workflow deployment stop control)

- Added a per-deployment Stop button with a confirmation dialog to the Workflow Deploy Status tab;
  terminal `stopped`, `failed`, and `removed` deployments do not show the action. It calls the
  existing project-authorized stop endpoint and reports API errors inline. Corrected the typed API
  response to match the handler's empty response. Verification: `npx.cmd tsc --noEmit`,
  `npm.cmd run lint` (0 errors; 23 existing warnings elsewhere), and `npm.cmd run build` pass. The
  Deployed as immutable frontend image `1.11.3-stop-deployment`; production container is healthy and
  gateway checks for `/` and `/index/ai-initiative` returned 200.

### 2026-09-15 (GigE fatal CUDA supervised recovery)

- Reproduced the field failure on `192.168.98.245`: after 24m32s and parser call 4500, nvinfer logged
  `cudaErrorIllegalAddress`, emitted `Buffer conversion failed` on the GStreamer bus, and left the
  process-wide CUDA context poisoned while the native process stayed alive. The native bus handler
  now classifies explicit CUDA-700/illegal-address messages and the actual inference-origin buffer
  conversion message as process-fatal, exits non-zero after normal cleanup, and lets the existing Go
  ingest supervisor restart the child and replay the desired camera/Workflow topology. Ordinary
  camera and non-inference conversion errors keep their existing isolation behavior. Added a native
  classifier self-test. Built on the Jetson with DeepStream 7.1 and MVS enabled; self-test passed;
  deployed binary SHA-256 is `c1d8ee7825cf623661486d273343c1ff592afe1c8252836e5e06e90fb72c29d4`.
  Post-deploy checks show one MVS camera and one inference branch replayed, a padded 1968x768 frame
  entering the pipeline, and active YOLO parsing. A real fatal recurrence/restart and the 30–60
  minute hardware soak remain required; this change provides recovery and does not claim to remove
  the original CUDA illegal-access trigger.

### 2026-09-23 (edge-agent — stalled-camera watchdog + real streaming status in heartbeat)

- **Root cause found on `192.168.76.97` (edge `mixing-6`):** camera `order-cam1` had been reporting
  `state: streaming` in `/api/status` for 3 days with `last_frame_at` frozen at 2026-09-20 and
  `last_error: "Could not open resource for reading and writing."`, despite the RTSP camera and
  network being fully reachable (`gst-discoverer-1.0` succeeded immediately against the live URL).
  `ai-edge-ingest-manager`'s own reconnect (`schedule_reconnect`/`stall_tick` in
  `deepstream-runtime/src/runtime/detail/reconnect_stats_bus.ipp`) never crashes the process, so the
  Go supervisor (`ingest_manager.go: Run()`), which only restarts on process exit, had no way to
  notice the camera was wedged — the only existing recovery was a manual `systemctl restart
  edge-agent`.
- **Fix — `edge-agent/ingest_manager.go` + `main.go`:** added `RunStallWatchdog`, a goroutine ticking
  every 30s that force-kills the native process (via canceling its stored `procCancel`, exploiting
  `exec.CommandContext`'s kill-on-cancel) when a camera that has streamed before shows no new frame
  for 5 minutes, with a 3-minute cooldown so a freshly-relaunched process gets real time to reconnect
  before the next check. `Run()`'s existing restart-with-backoff loop then relaunches it — the same
  recovery an operator did by hand, now automatic.
- **Fix — heartbeat visibility gap:** `beat()` (`heartbeat.go`) was only ever reporting
  `CheckCameras`'s TCP-dial reachability (`connected`/`no_signal`) to the server, which is why the
  backend never saw anything wrong for 3 days — the RTSP port stayed open the whole time even though
  the pipeline was dead. `camera.go`'s `overlayIngestStatus` now replaces that with the native
  ingest process's real per-camera state (`streaming`/`stalled`/`reconnecting`/`connecting`) and its
  `last_error`, when single-ingest v2 is running. Added `last_error` to the shared `CameraStatus`
  contract on both `edge-agent/camera.go` and `ai-service/internal/domain/edge.go`; `ai-service`
  already special-cased `status == "streaming"` for `LastSeenAt` and stores the camera JSON blob
  flexibly, so no DB migration was needed and no ai-service redeploy was required for this to work
  (the new field is `omitempty`, ai-service just won't persist `last_error` until it is redeployed).
- **Verification:** `go build`/`go vet`/`go test ./...` clean on both `edge-agent` and `ai-service`.
  Deployed the rebuilt `edge-agent` (SHA-256 `dcdb92117bf43de56222b02af58b00883444c2643693ea75c2962eb880c02cc5`)
  to `192.168.76.97` only (`ai-service` left un-deployed — additive/backward-compatible, by explicit
  choice). Restart replayed `order-cam1` cleanly (streaming, inference chain, exact-frame snapshots
  all reattached); confirmed via `/api/status` that `cameras[].status` now reads `"streaming"` with a
  live `last_frame_at` on the following heartbeat tick, not just `"connected"`.
- **Also this session:** refactored `deepstream-runtime/src/ingest_manager.cpp` (~5,700 lines) into
  16 `runtime/detail/*.ipp` responsibility files, one translation unit preserved (verified
  byte-identical via full include-order expansion diff against the pre-refactor source); fixed a
  real crash (`json_object_get_string_member` returning NULL for a non-string JSON field, e.g.
  `request_id` sent as a number, crashed the whole ingest manager via an unguarded
  `std::string(nullptr)`) with a new `json_string_member` guard used at every control-line read; both
  verified and deployed to `192.168.98.245`. Removed the edge-agent local UI's (`:9090`) per-camera
  "Image settings" panel (exposure/gain/frame rate/crop/flip/live preview) for GigE/MVS cameras —
  that tuning now happens directly on the camera via the MVS GUI instead — deleting the now-dead
  `gige_preview.go` and the `/api/gige/apply|read|preview/*` routes/handlers behind it; kept
  `/api/gige/discover` (camera scan) since Camera setup itself is unchanged. Locked the Server URL
  field in the same UI to the fixed platform gateway (`fixedServerURL` in `config.go`), enforced
  both client-side (readonly input) and server-side (`handleSaveConfig` always overwrites
  `fc.ServerURL`), matching the existing Edge-identity lock pattern.
- **Also this session (frontend-v2 gateway routing bug, unrelated to edge-agent):** found and fixed
  a production nginx bug on the gateway (`192.168.100.9`) where `/admin/edge-registry`,
  `/admin/workers`, and `/admin/python-packages` (frontend-v2's own admin pages, live since the
  2026-09-17 cutover) were being swallowed by the older, shorter `location /admin` prefix meant for
  the separate legacy `admin_portal` service (auth-service's admin UI on `192.168.100.24:3000`),
  which still redirects to the pre-migration domain `dx.ai-vision.srt`. Added three more-specific
  `location` blocks (nginx picks the longest matching prefix regardless of file order) routing those
  three paths to the `frontend` upstream instead. Backed up
  `~/gateway/nginx/nginx.conf.bak-admin-routing-fix-<timestamp>` before editing; the fix required a
  full `docker compose restart nginx` (not `nginx -s reload`) because of the bind-mount-inode gotcha
  documented in the 2026-09-17 cutover entry, and the container's actual config path is
  `/etc/nginx/conf.d/default.conf`, not `/etc/nginx/nginx.conf`. Verified all three paths now return
  frontend-v2 HTML (`data-theme="tianyan"`) while `/admin` root still correctly goes to the legacy
  `admin_portal`.
- **Version bump:** `platform_version` 0.1.14→0.1.15, `edge_agent` 1.9.18→1.9.19, `ai_service`
  0.1.1→0.1.2 (patch — `last_error` field addition, not yet deployed).

### 2026-09-24 (logic generation grounded in Node Setup; edge-agent Edge Key field)

- **Problem (reported on `Size Mark Detection` → `sizemark ocr tl5`):** Generate logic returned code
  comparing `class_name == 'character'` and reading `obj.zone_id/zone_name/inside/transition`, while
  Model `model-1` (`ocr-sizemark` v1) has 36 single-character classes A–Z, 1–9, 0, tracking off and no
  zones. Root causes: (1) class names live in the model version's `output_metadata`, never in
  `draft_json`, and the prompt builder read only the draft; (2) the prompt did not state the object
  fields, the two event shapes, or which fields exist without zones/tracking; (3) validation only
  checked safety, never the Node Setup; (4) the old fixed-pipeline `GenerateQuickSetupCode`
  (Ollama, hardcoded `camera-1`/`model-1`/`event-output-1`) was dead code no handler called, which
  made the real path easy to misread.
- **Runtime contract, from source:** the Edge sends `main(event)` two shapes
  (`deepstream-runtime/.../inference_pose.ipp`): *frame* events (`camera_key, frame_num,
  frame_pts_ns, occurred_at, models{<key>: {task, objects[{track_id, class_id, class_name,
  confidence, bbox}]}}`, ~5/s, **no snapshot/object_crop evidence** because no exact frame travels
  with them) and *zone_transition* events (top-level class/zone/transition fields, **no `models`**).
  Pose frames add `people[{confidence, bbox, keypoints[{index,x,y,confidence}]}]`.
- **ai-service `usecase/quicksetup`:** `LogicContext` (context.go) built from the draft + resolved
  model versions (class names, keypoint count, tracking, zones, event node, callable tools; never
  RTSP URLs, base URLs, headers or credentials) is the single source for the prompt (prompt.go —
  exact class list, OCR assembly guidance only for all-single-character models, per-kind fields and
  evidence limits, tracking-conditional rules), the contract check (contract.go + pytokens.go — a
  Python tokenizer and type walker from `event` → `models[...]` → `objects` → loop variables;
  rejects unknown model keys/fields, class/zone/transition literals outside the setup, `confidence
  >= 1`, wrong tool node keys; reports all violations so one retry fixes them), and a sandboxed
  **dry-run** (dryrun.go + dryrun_harness.py — replays synthetic events of every kind this Workflow
  produces through `main(event)` with the Edge's own `metadataPrelude` classes and `tools` call
  surface; restricted builtins/imports, nonce-signed verdict; on Linux runs as `nobody` in its own
  process group with CPU 5 s / AS 512 MiB / FSIZE 0 limits). Failures from every stage feed the
  existing retry. New `GET /v1/projects/{p}/workflows/{w}/logic-context`. Model version resolution
  (pinned UUID vs newest-of-task) moved into `model.UseCase.ResolveWorkflowModel`, now shared by the
  Edge model download, deployment validation and generation (messages unchanged). Dead
  `GenerateQuickSetupCode` + its tests removed. Dockerfile adds `python3` (dry-run only);
  `LOGIC_DRYRUN_PYTHON` (default `python3`, empty disables).
- **frontend-v2:** Generate Code tab gets a Save button; Generate logic saves the draft first when
  dirty (the generator reads the saved draft) and stops if saving fails; "What the generator sees"
  panel (`LogicContextPanel` + `useLogicContext`); the AI-coding-guide prompt now comes from the
  server's contract instead of a client-built copy; `Insert template` no longer reads
  `event.class_name` unguarded (it crashed on every frame event). `useWorkflowEditor.save()` returns
  success; DeployDialog no longer publishes after a failed save.
- **Verification:** ai-service `go build`/`go vet` (Windows + `GOOS=linux`) and full `go test ./...`
  pass; quicksetup 21 tests + model resolver table test. Regression fixture reconstructs
  `sizemark ocr tl5` from the editor screenshot (the production DB read was not permitted this
  session) and asserts the **exact reported code is rejected** with the `character` and `zone_id`
  violations, with a negative control; disabling the contract check turned
  `TestGenerateLogicCodeRetriesTheUserReportedCodeIntoCorrectOCR` red, re-enabling it green. Dry-run
  tests ran real Python 3.12 locally and, as root in `golang:1.24-alpine`, proved the uid drop to
  65534 (no `/root` access), `MemoryError` on a 900 MB allocation, and the CPU kill.
  frontend-v2 `tsc`, `eslint` (changed files) and `npm run build` pass. **Not verified:** no browser
  run (the new endpoint is not deployed yet), no generation against the production LLM.
- **Known limitations:** frame events cannot carry snapshot/object_crop evidence, which matters for
  OCR use (runtime gap, not addressed here); the dry-run skips code importing installed third-party
  packages absent from the ai-service image; the contract check is conservative and leaves untyped
  values (dynamic keys, values passed through variables) to the dry-run.
- **Also this session:** `edge-agent` local UI (`:9090`) gained an editable Edge Key field
  (`handleSaveConfig` accepts `edge_key`, blank keeps the current one; project/device type stay
  Registry-owned); deployed to `192.168.98.245`, which then connected. Workspace `CLAUDE.md` gateway
  address updated to `192.168.100.9`.
- **Version bump:** `platform_version` 0.1.15→0.1.16, `ai_service` 0.1.2→0.1.3, `frontend`
  0.1.2→0.1.3 (`frontend-v2/package.json` 0.1.0→0.1.1), `edge_agent` 1.9.19→1.9.20.
- **Deployed (operator ran the rollout; images built locally and shipped with `docker save | ssh
  docker load`):** `192.168.100.5` `AI_SERVICE_IMAGE=ai-service:1.10.16-logic-grounding` (previous
  `1.10.15-camera-last-error`, `.env.bak-pre-logic-grounding` kept for rollback); `192.168.100.6`
  `ai-frontend-v2:1.0.3-logic-grounding` (previous `1.0.2-node-buttons`,
  `docker-compose.yml.bak-1.0.2`). Checked: `/health` healthy, `python3` 3.12.14 in the container,
  no errors in logs, gateway `/` 200, `logic-context` route present in OpenAPI and 401 without
  auth, frontend container healthy.
- **Found after the deploy request, before rollout:** a second pre-deploy generation used
  `class_name = obj.class_name` then `'character' in class_name.lower()`. The new contract check
  rejects its `obj.zone_*`/`inside`/`transition` reads, but a class name copied into a local
  variable and a substring test are not checked yet (the dry-run passes such code with a "no
  EventLog" note). Tracked in Phase 4 Next.
- **Regression found on first live use, fixed:** every Generate logic call returned 422 "validation
  failed" in ~0.2 ms — huma rejected the body (`expected required property zones to be present`)
  because frontend-v2 stopped sending the unused `zones` field while the input struct still declared
  it without `omitempty`. `zones` is now optional (still accepted for the legacy frontend).
  `TestGenerateQuickSetupCodeBodyAcceptsWithAndWithoutZones` posts both shapes through huma: it
  failed with the exact production error before the fix and passes after; full `go test ./...`
  green. `ai-service:1.10.17-optional-zones` rolled out on `192.168.100.5` (operator).
  Version: `platform_version` 0.1.16→0.1.17, `ai_service` 0.1.3→0.1.4.
- **Deploy blocked by Event node config, fixed (frontend-v2):** Review & Deploy failed with
  `schema_version must be a positive integer · output_schema must be a JSON object ·
  persistence_mode must be none or full_payload`. The backend tool registry publishes defaults only
  as `config_schema` property `default`s (there is no `default_config`), and `EventConfig` renders
  those defaults without storing them, so a seeded Event node carried only `event_type`.
  `lib/workflowEditor/configDefaults.ts` (`withConfigDefaults`) now stores every schema default on
  add, on seed, and when an existing Workflow is opened (which marks it unsaved so the repair is
  saved). Backend `TestEventSchemaDefaultsSatisfyEventValidation` proves registry defaults +
  `event_type` pass `validateEventToolConfig`, and reproduces the three reported errors without
  them. frontend-v2 `tsc`/`eslint` clean; built `ai-frontend-v2:1.0.4-config-defaults`, loaded on
  `192.168.100.6`, rolled out (operator). Version: `platform_version` 0.1.17→0.1.18,
  `frontend` 0.1.3→0.1.4 (`frontend-v2/package.json` 0.1.1→0.1.2). Checked the helper against
  the Event manifest marshalled exactly as the API serves it: it stores `schema_version` 1,
  `output_schema`, `persistence_mode` `full_payload`, `retention_days` 30, is idempotent, and keeps
  author values.
- **Node Setup: per-node save + saved/valid check; zones drawn on a still frame (frontend-v2,
  requested "save config by node … ติกถูกสีเขียว" and "ไม่ต้องเปิด stream ตลอด"):**
  `useWorkflowEditor` now derives `dirty` and per-node unsaved state by comparing the current
  definition with the last saved draft (instead of a manually set flag), adds `saveNode(id)` which
  writes only that node's config onto the saved draft (other nodes' edits, `main.py` and removals
  stay unsaved), and validates every saved draft with the backend validator Deploy uses, mapping
  errors to nodes. Each node shows an amber dot (unsaved), a red icon plus the messages (saved but
  would fail Deploy), or a green check (saved and valid) — previously the check meant only "schema
  `required` fields present", which Camera in edge-camera mode could never satisfy. The zone editor
  no longer keeps the WebRTC preview open while a Camera node is expanded: `useCameraFrame` opens
  it only until one frame decodes, stores it as a still (cached per camera for the session) and
  closes the stream; "Refresh frame" repeats that, and "Live view" streams on demand and stops by
  itself after 60 s, keeping its last frame. `tsc`, `eslint`, `npm run build` clean. **Not
  verified in a browser** (no authenticated session here); built `ai-frontend-v2:1.0.5-node-save`
  (includes 1.0.4) and loaded on `192.168.100.6`, rollout pending (operator). Version:
  `platform_version` 0.1.18→0.1.19, `frontend` 0.1.4→0.1.5 (`frontend-v2/package.json` 0.1.2→0.1.3).
  Rolled out (operator).
- **GigE CUDA crash — root cause found, fix installed on `.245`, production verification pending
  (Phase 11 "eliminate the CUDA trigger"):** after deploying `sizemark ocr tl5`, inference ran ~55 s
  (5–9 characters/frame at 0.93–0.98) and then failed with `cudaMemset2DAsync …
  cudaErrorIllegalAddress` + `nvbufsurftransform_copy … Failed in mem copy`; the poisoned process
  made the next `/live` Raw session segfault. Reproduced **without a camera** on `.245` by mirroring
  the production chain (videotestsrc BGR 1600×1120 @45 fps → videoconvert → nvvideoconvert →
  nvstreammux 1280×720 → nvinfer, production engine + config): with the host→NVMM upload
  `nvvideoconvert` on its Jetson default (VIC) every run failed — 1:40, 1:09 (no mux scaling), 0:19
  (standard 1920×1080, so padding is not the cause), 0:39 and 0:39 (mux or nvinfer moved to GPU but
  upload still on VIC). With only the upload on the GPU (`compute-hw=1`) it ran 6 min clean, then a
  20-min soak ~38,400 frames with 0 errors; all-GPU also 20 min / ~27,000 frames / 0 errors. Only
  the GigE/MVS path does a host→NVMM upload (RTSP decodes straight into NVMM), which is why only
  GigE Edges hit this. Fix: `deepstream-runtime` `compute_hw.ipp` — the MVS ingest `nvvideoconvert`
  runs on the GPU; mux/nvinfer/preview keep their defaults; `EDGE_COMPUTE_HW=default` reverts
  without a rebuild. Built on `.245` (warning-free, self-tests pass, SHA-256
  `6e27d2521d97b1c02dba95d94499ada3eeef128d454d6dee073ef690dffd945d`),
  `deploy/install-edge-vic-upload-fix.sh` (checksum, self-tests, backup, rollback); installed by
  the operator at 15:30, 0 mem-copy/illegal-address errors since. **Not yet verified in
  production:** since 15:30:48 the device reports as Edge `edge-8gb-tl5` and runs no inference
  branch, so the fix has not yet carried a real deployment. Version: `platform_version`
  0.1.19→0.1.20, `edge_agent` 1.9.20→1.9.21.
  **Verified in production (same day):** `sizemark ocr tl5` redeployed to `edge-8gb-tl5` at
  16:54:20; 27 minutes of continuous inference on the real GigE camera with 0 mem-copy /
  illegal-address / cudaError and 0 crash restarts (before the fix it crashed within ~55 s every
  time). Real detections observed (0.85–0.97 per character) when a marked item was in view.
- **`/live` black flicker — traced, fix installed, awaiting browser confirmation:** the preview
  alternated a clean frame with solid black. Ruled out by measurement on `.245`: the camera (every
  frame 77–82 mean, never black, 0 lost GigE packets), the GPU upload (0 black frames on GPU or VIC,
  with inference running), the NVENC encoder (encode→decode, and FFmpeg strict software decode, 0
  errors), the viewer leg's leaky queue (0 overruns — it drops no encoded frames), the network to
  the browser (1,000 video-sized packets, 0% loss, 1.4 ms) and renegotiation (one offer/answer).
  One real defect found: the MVS feed caps declared a fixed 15 fps while the camera delivers
  ~52 fps, so NVENC budgeted bits for 15 fps — offline, the same stream came out at ~6.9 Mbps
  (3.4× the 2 Mbps target) labelled H.264 level 3.1, too low for 720p at 50 fps; declaring 50 fps
  gave ~3 Mbps (worst-case pattern) at level 3.2. Fix (`mvs_camera.ipp`): the feed declares the
  camera's own `ResultingFrameRate` (fallback `AcquisitionFrameRate`) and replaces it with the
  measured delivery rate whenever that is >20% off over a 2 s window — no fixed rate. Installed on
  `.245` (SHA-256 `86de0b0722cef0845f2b136cde01354bb2b58fbdb6d00420bf03316858de2ccf`, logs
  "preview feed 1600x1120 at 52.06 fps (camera)"); `deploy/install-edge-vic-upload-fix.sh`
  updated to this build. **Not yet confirmed that it removes the flicker** — needs a browser check
  (and `chrome://webrtc-internals` stats if it persists). Temporary diagnostics used for the
  investigation were removed. Version: `platform_version` 0.1.20→0.1.21, `edge_agent`
  1.9.21→1.9.22.

### 2026-09-25 (edge-agent — preview diagnostics for the WebRTC ICE failure)

- **Problem:** the browser reported "WebRTC connection failed — … media path (ICE)". Logs for session
  `6b473b09` showed the Agent's relay goroutine ending silently at 17:34:45, and the native viewer
  leg kept streaming for 3m46s after the browser deleted the session — cause unknown. The company
  bandwidth limit is a candidate. Per request, no fix yet: logging added so the scenario can be
  reproduced and read.
- **Delivered:** `live_preview.go` logs "relay started", the exit reason on every exit path, whether
  `stop_preview` was delivered, poll errors, the backend's terminal status and native `preview_state`;
  `StopPreview` now returns an error. Native runtime logs `stop_preview` (including unknown sessions)
  and per-viewer WebRTC stats every 5 s (sent packets/bytes, PLI, NACK, browser-reported loss, RTT,
  jitter). Installed on `edge-8gb-tl5` 2026-09-25 07:44 (backups `/usr/local/bin/*.bak.<ts>`);
  recorder `/tmp/scenario-rec.sh` writes filtered journal to `/tmp/scenario/edge.log` and NIC
  counters every 5 s to `/tmp/scenario/net.log`.
- **Pending:** reproduce, read logs, then decide the fix (including the leaked viewer leg).
  Version: `platform_version` 0.1.21→0.1.22, `edge_agent` 1.9.22→1.9.23.

### 2026-09-25 (edge-agent — black flicker in GigE live preview fixed)

- **Problem:** /live (RAW and AI overlay) flickered black on the GigE camera of `edge-8gb-tl5`. A
  frame-by-frame read of a screen recording showed about half the frames fully black (0,0,0 inside
  the video area). Browser stats showed 0 loss, so the network and bandwidth limit were ruled out.
  A new camera-side check (`frame-quality`: sampled luma + `nLostPacket`) showed 0 dark frames and
  0 lost packets, so the black frames were created in the pipeline.
- **Root cause:** since 2026-09-24 the GigE host→NVMM upload runs on the GPU (`compute_hw.ipp`,
  VIC-crash fix), and that copy is asynchronous. The preview transcode leg's `nvvideoconvert`
  (NVMM→NV12 for NVENC) ran on VIC and read surfaces before the upload had landed.
- **Fix:** `ensure_preview_transcode` runs that convert on the GPU too when the source is an MVS
  feed (`use_gpu_for_upload(convert)`); RTSP sources are unchanged. Confirmed with the user in
  AI overlay mode (flicker gone) using a temporary env toggle, then made permanent; toggle and probe
  removed. `frame-quality` stays, logged every 60 s. Installed on `edge-8gb-tl5` (sha `0053d951…`);
  `deploy/install-edge-vic-upload-fix.sh` points to this build.
- **Open:** (1) the inference branch (`nvstreammux`/`nvinfer`) consumes the same GPU-uploaded
  surfaces on its default engine. It is not verified whether it also sees unfinished surfaces
  (`yolo-parser` logs `max_conf=0.00000` constantly on this deployment). (2) New relay logging
  caught session `373c55c6` ending after 1 s on backend `HTTP 500: failed to relay signal`
  (preview ICE relay). ai-service side not yet investigated. (3) Frontend reuses the old
  RTCPeerConnection after an Edge restart/mode switch ("order of m-lines … doesn't match"); a page
  refresh works around it. Version: `platform_version` 0.1.22→0.1.23, `edge_agent` 1.9.23→1.9.24.

### 2026-09-25 (edge-agent — GigE inference went blind after a live preview opened)

- **Problem:** on `edge-8gb-tl5` the detector's `max_conf` fell to exactly `0.00000` (an empty scene
  still gives ~0.001) whenever the live preview leg attached, and stayed there after live closed
  until a restart or a later re-attach. It looked tied to AI-overlay mode but was not: the overlay
  path only reads metadata. The trigger was the preview leg joining the NVMM tee. It happened at
  random per attach (08:47 did not trigger; 08:27 cleared it).
- **Evidence:** a temporary luma probe on the nvstreammux sink (NvBufSurfaceMap, CPU) read Y=0 on
  105/105 samples after an attach (never written; video black is 16) while surface metadata
  (memType 4, NV12, 1600x1120, pitch 1792) did not change. With a temporary toggle putting
  nvstreammux + nvinfer scaling on the GPU, the same probe still read 0. But the model kept
  detecting (0.94–0.98) through 5 AI-mode opens. So after renegotiation, the GPU-uploaded GigE
  surfaces (`compute_hw.ipp`) are readable only on the GPU, and VIC/CPU reads return zeros. The same
  mechanism caused this morning's preview flicker (entry above; its "async race" explanation is
  superseded by this).
- **Fix:** `branch_needs_gpu_scaling` marks a branch fed by an MVS camera (when the GPU upload is on).
  Such a branch sets `nvstreammux compute-hw=GPU` and `scaling-compute-hw=1` in the nvinfer config.
  RTSP-only branches are unchanged; `EDGE_COMPUTE_HW=default` reverts upload and scaling together.
  Diagnostic probes and toggle removed. Installed on `edge-8gb-tl5` (sha `65f6a4f5…`, self-tests
  pass), log "branch … scales on the GPU (GigE source)".
- **Open:** any future VIC/CPU consumer of a GigE NVMM feed must also convert on the GPU. This
  includes the GigE evidence snapshot leg (`nvjpegenc`), not built yet ("camera not buffered"),
  and a VIC-based tracker config. Version: `platform_version` 0.1.23→0.1.24, `edge_agent`
  1.9.24→1.9.25.

### 2026-09-25 (frontend-v2 — live AI overlay boxes stacked; new box style)

- **Problem:** on /live AI overlay for `sizemark ocr tl5`, detections piled up into a solid green
  band with unreadable labels. The model returned 7–9 characters per frame. Cause: boxes were
  keyed `${track_id}-${class_id}`, and with tracking off every object has `track_id -1`, so repeated
  characters had duplicate React keys and stale boxes were never removed. Labels also always showed
  `#-1`, and the SVG used a 0–1 viewBox with `preserveAspectRatio="none"`, stretching text.
- **Delivered:** `components/projects/live/DetectionOverlay.tsx` draws in video pixel space
  (intrinsic `videoWidth/Height`): a faint outline + fill, bold corner brackets, and a white outlined
  label. Wide boxes get "Class [track] · NN%" right-aligned above; narrow boxes get only the class,
  centred. Track id is hidden when `track_id < 0`, and boxes are keyed by position.
  `LiveMonitorView` uses it. `tsc --noEmit` and eslint are clean; the look was checked by rendering
  the component over a frame from the recording. Deployed 2026-09-25 as `ai-frontend-v2:1.0.6-live-overlay` on 100.6 (backup `docker-compose.yml.bak-1.0.5`).
  Version: frontend-v2 0.1.3→0.1.4, `platform_version` 0.1.24→0.1.25.

### 2026-09-25 (live preview — first session of an open died; backend 500 "failed to relay signal")

- **Problem:** many /live opens failed within 1–2 s ("Live preview negotiation failed — … order of
  m-lines in subsequent offer doesn't match", or an ICE error), and the user pressed Start again.
  Meanwhile the Edge logged `HTTP 500: failed to relay signal` on its ICE trickle. ai-service
  request logs showed the order: the browser answered, then DELETEd the session, and the Edge's
  next ICE POSTs hit the ended session → hub `ErrLiveSessionTerminal` → unmapped → 500.
- **Root cause:** the native runtime created an offer on **every** webrtcbin `on-negotiation-needed`.
  A repeat after the first offer reached a browser that had already answered, and it failed there.
  The same cause produced the "m-lines" error reported at 08:18, first taken for RTCPeerConnection
  reuse; `runWebRTC` builds a new peer per session, so that guess is withdrawn.
- **Fix:**
  - **edge-agent native:** `PreviewSignalCtx.offered` (atomic) allows one offer per session;
    repeats are logged ("ignoring repeated negotiation-needed").
  - **edge-agent Go:** `liveSessionGone` (404/410) stops retries and ends the relay quietly
    ("session already closed by the browser"), with no `reportLiveFailure`.
  - **ai-service:** `livepreview.pushSignal` classifies a failed push as `ErrNotFound`/new
    `ErrSessionEnded`, and the handler maps `ErrSessionEnded` to 410.
  - **frontend-v2:** a remote ICE candidate that `addIceCandidate` rejects is logged and skipped
    instead of ending the session.
- **Verification:** Go `go vet` + `go test ./...` (edge-agent, incl. new
  `TestLiveSessionGoneOnlyForMissingOrEndedSessions`); ai-service livepreview/handler/hub tests
  incl. new `TestPushEdgeSignal_EndedSessionIsGoneNotServerError`; frontend `tsc` + eslint clean;
  native build clean, self-tests pass. Edge installed 10:03 (runtime sha `628a1822…`, agent
  `2641849a…`). Images built locally: `ai-frontend-v2:1.0.7-live-ice`,
  `ai-service:1.10.18-live-gone`. **Rollout to 100.6/100.5 left to the user.**
- Version: `platform_version` 0.1.25→0.1.26, `edge_agent` 1.9.25→1.9.26, `ai_service` 0.1.4→0.1.5,
  frontend-v2 0.1.4→0.1.5.

### 2026-09-25 (edge-agent — exact-frame snapshots for GigE cameras; restart no longer stops deployments)

- **Problem:** GigE (MVS) cameras never produced snapshot/object_crop evidence. The JPEG ring was
  built only for cameras with zones and only when the Agent sent an `evidence_dir`, which it never
  does for GigE. Frame (`detect`) events never carried a snapshot at all, so OCR-style Workflows
  without zones had no stills.
- **Delivered (native):**
  - The ring is built for a GigE camera feeding an inference branch; zones are not required.
  - Frames pass through `nvvideoconvert` (compute-hw=GPU, **`disable-passthrough`**) before
    `nvjpegenc`. With passthrough (same caps in/out) the encoder got the original GPU-uploaded
    surface and every snapshot was black (0,0). Seen on the first install, fixed and re-verified.
  - `emit_primary_metadata` attaches `snapshot_path` wherever the camera has a ring.
  - Snapshots live on tmpfs (`/dev/shm/ai-edge-snapshots/camera-<id>`, override
    `EDGE_SNAPSHOT_DIR`, bounded by `kSnapshotMaxFiles`), so the per-event JPEGs do not wear the
    flash. The Agent copies only claimed frames into `evidence/claims` on disk.
  - RTSP cameras without zones are unchanged.
- **Delivered (Agent):** `DeploymentSupervisor.exiting` + `reportIntentionalStop`. An Agent that is
  only exiting no longer posts `stopped`. The status field is both desired and observed, so the post
  left the deployment stopped after a plain `systemctl restart` (seen 10:40; it had survived earlier
  restarts only by racing process exit). Test `TestReportIntentionalStopSkipsStatusWhileAgentExits`.
- **ai-service:** the logic prompt's evidence note for frame/pose events now says stills are
  captured when the camera keeps exact frames (GigE, or zones) and skipped otherwise, replacing the
  flat "NOT captured".
- **Verified on edge-8gb-tl5:** log "exact-frame snapshots ready (/dev/shm/…/camera-0, GPU copy)".
  Snapshots are uploaded (`kind=snapshot`, ~196 in the first minute). A claimed frame is
  1600×1120, luma 7–243, readable OCR text. A restart at 10:55 resumed the deployment by itself.
  Native self-tests and edge-agent `go vet` / `go test ./...` pass; ai-service quicksetup tests pass.
- **Open:**
  - Snapshots uploaded 10:52–10:55 (before the passthrough fix) are black.
  - The deployed logic requests a snapshot on almost every frame event (~5/s ≈ 1 MB/s of evidence).
    Worth reviewing in the Workflow.
  - GigE video clips are still not buffered ("camera not buffered").
  - ai-service/gateway clocks run ~4 min behind the Edges and browsers ("4m ago" right after
    Start).
  - Old deployments v1–v4 sit in `remove_pending`.
  - Version: `platform_version` 0.1.26→0.1.27, `edge_agent` 1.9.26→1.9.27 (the ai-service prompt
    change was reverted with the rollback).
- **ROLLED BACK 11:05 (same day) — the GigE snapshot leg crashes CUDA.** With the real GPU copy
  (`disable-passthrough`), nvinfer hit `cudaErrorIllegalAddress` ("Preprocessor transform input
  data failed", TRT enqueue error 700) 10 s–2 min after every start. The runtime restart-looped and
  the redeployed branch timed out ("timed out waiting for single-ingest branch"). Tally: 0 fatal
  CUDA errors in 1.5 h without the leg (09:16–10:40), 6 in 4 min with it (10:55–10:59). The native
  runtime is back on `628a1822` (the master build): branch attached, 0 fatal CUDA in the first
  2 min, detection normal. The bad binary is kept on the Edge as `ai-edge-ingest-manager.bad-snapshot-4bc2b1d4`.
  The Agent restart fix (`reportIntentionalStop`) stays deployed; it is unrelated.
  **GigE snapshots are therefore NOT available.** The snapshot-leg source changes remain on branch
  `feat/gige-evidence-snapshot`, undeployed. Next: find a copy path that does not race the GPU
  upload. For example, encode from the host BGR frame the MVS thread already holds (CPU JPEG at event
  rate only), instead of a third GPU consumer on the NVMM tee.
- **Redone the same day (12:27) — GigE snapshots from host memory, no GPU.**
  - **Capture:** a probe on the MVS appsrc src pad keeps refs to the last 12 host BGR buffers,
    keyed by the PTS appsrc stamps. That is the `buf_pts` nvinfer reports, so the match is exact
    (0 "neighbouring frame" lines).
  - **Encode:** `write_snapshot_for_pts` encodes the chosen frame on the CPU through a private
    `appsrc → jpegenc(q90) → appsink` pipeline, separate from ingest and rebuilt on failure.
    Nothing new consumes the NVMM tee.
  - **Where it applies:** GigE cameras feeding inference (with or without zones). RTSP keeps the
    NVMM ring for zone cameras, now on tmpfs. Frame events carry `snapshot_path` wherever a camera
    has either ring. Teardown releases the probe, refs, caps and encoder
    (`stop_host_snapshots`, also called from `teardown_mvs_ingest_source`).
  - **Measured on edge-8gb-tl5:**
    - encode 39–46 ms per 1600×1120 frame, ~850 KiB;
    - inference unchanged at 52.1 fps (yolo-parser calls/s before vs after);
    - 10-min soak: 0 fatal CUDA, 0 branch restarts, 0 encode failures, 41 snapshot uploads with
      the user's throttled logic;
    - tmpfs 56 KiB; ingest RSS 585 MB / CPU 150% (was 601 MB / 170%);
    - a claimed snapshot is the real frame (luma 0–255).
  - **Build:** sha `0931d20a…`, self-tests pass.
  - **ai-service prompt:** frame/pose evidence note re-applied — snapshot when the camera keeps
    exact frames; object_crop not for frame events (they have no single top-level bbox); video
    only on RTSP.
  - **Open:** GigE video clips; the prompt change needs an ai-service rollout. Version:
    `platform_version` 0.1.27→0.1.28, `edge_agent` 1.9.27→1.9.28, `ai_service` 0.1.5→0.1.6.

### 2026-09-25 (dashboards — KPI widget never counted)

- **Problem:** a KPI widget on the Size Mark Detection dashboard always showed 0. Every
  `POST /v1/projects/{key}/events/analytics` returned 422. With no dimension and no time bucket
  the SQL was `SELECT 'Total' … GROUP BY 'Total' ORDER BY 'Total'`, which PostgreSQL rejects
  ("non-integer constant in ORDER BY/GROUP BY", reproduced on postgres:16). The handler maps
  every repository error to 422, and `AnalyticsWidget` swallowed the error and rendered
  `points[0]?.value ?? 0`.
- **Fix:**
  - **ai-service:** SQL built by `buildEventAnalyticsSQL`. A total is a plain aggregate with no
    GROUP BY/ORDER BY/LIMIT, one row that is 0 when nothing matches. Tests
    `TestBuildEventAnalyticsSQLTotalHasNoConstantGroupBy` and
    `TestBuildEventAnalyticsSQLGroupsByDimensionAndBucket`. The generated KPI and dimension SQL
    also ran against a postgres:16 migrated from `migrations/`.
  - **frontend-v2:** the widget shows the query error instead of a silent 0.
- **Note:** count works for every persistence mode (rows are always stored). Breakdowns/measures
  on `payload.*` need `full_payload`.
- **Verification:** ai-service repository, usecase/event and http tests pass; frontend `tsc` +
  eslint clean. **Not deployed.** Version: `platform_version` 0.1.28→0.1.29, `ai_service`
  0.1.6→0.1.7, frontend-v2 0.1.5→0.1.6.

### 2026-09-25 (frontend-v2 dashboards — table widget: payload columns and evidence)

- **Problem:** the table widget was a fixed list (event type, edge, camera, time). It could not show
  payload values (e.g. the OCR `text`) or evidence.
- **Delivered:**
  - **Settings:** `DashboardWidget` gains `columns` (built-in `edge`/`camera_key` or `payload.*`
    paths, in pick order), `evidence` (`snapshot`/`object_crop`/`video`) and `rows` (5–50).
    `TableWidgetConfig` in the widget dialog picks columns from the Event catalog fields. A custom
    payload path can be typed (validated `a.b` form) for types whose schema declares none.
  - **Widget:** `EventTableWidget` renders on the shared `DataTable`: Time + chosen columns
    (nested payload lookup, objects shown as truncated JSON) + evidence columns. Evidence is
    fetched per Event only when an evidence column is selected. `EvidenceCell` shows a thumbnail
    or a Play button that opens full size in the shared `Dialog` (`<img>` / `<video controls>`).
  - **Errors** are shown instead of an empty table. `EventFeedWidget` now only renders
    `latest_evidence`. Old table widgets default to the previous Edge/Camera columns.
  - No backend change: `validateDashboardDefinition` accepts free-form widgets.
- **Limits:**
  - Payload columns need the Event node's `full_payload` persistence (with `none` the payload is
    not stored and the cells show "—").
  - Presigned evidence URLs expire; a reload refreshes them.
  - Video exists only for RTSP cameras for now.
- **Verification:** `tsc --noEmit` and eslint clean; production image builds
  (`ai-frontend-v2:1.0.9-table-widget`). Not yet exercised in a browser. Version: frontend-v2
  0.1.6→0.1.7, `platform_version` 0.1.29→0.1.30.

### 2026-09-25 (members — "Failed to create user")

- **Problem:** creating a member from frontend-v2 `/manage-member` failed (`POST /v1/users` → 422).
  The UI allowed a password of 6+ characters, but ai-service requires 12+ (`minLength:"12"` and
  `validatePassword`, which trims). The UI showed only the generic message. The legacy
  `frontend/` manage-member page had the same 6-character rule.
- **Fix:**
  - **frontend-v2:** `MIN_PASSWORD_LENGTH`/`isPasswordLongEnough` in `lib/usersApi.ts` (trimmed,
    12), used by `MemberDialog` and `ResetPasswordDialog` (hint "At least 12 characters").
    `readErrorMessage` appends huma's per-field validation messages.
  - **frontend (legacy):** the same 12-character rule and texts on `/index/manage-member`.
  - **ai-service:** `createUser` maps `ErrPasswordTooShort`→422 and a duplicate employee ID
    (`ErrEmployeeIDTaken`, unique violation)→409 instead of 500. `employee_id`/`name` get
    `minLength:"1"`. `resetPassword` maps a short password to 422 instead of "user not found"
    (404). Test `TestIsUniqueViolation`.
- **Verification:** ai-service auth + http tests pass; frontend-v2 and frontend `tsc` clean,
  frontend-v2 eslint clean. Images built: `ai-service:1.10.21-user-errors`,
  `ai-frontend-v2:1.0.10-users-table` (also carries the table widget); legacy frontend not built.
  Version: `platform_version` 0.1.30→0.1.31, `ai_service` 0.1.7→0.1.8, `frontend` 0.1.2→0.1.3,
  frontend-v2 0.1.7→0.1.8.

### 2026-09-29 (edge-agent — Edge-local live view over WebRTC) — In Progress

- **Direction (user, 2026-09-29):** the dashboard in the frontend stays layout/analytics only (no
  live stream there). Operators get a smooth live view on the Edge itself at `:9090/live`.
  Later steps planned: an Edge display that pulls a dashboard layout from the backend and renders
  it from a local event store kept 3 h (events still delivered to the backend as before).
- **Delivered (step 1):**
  - **Page:** `GET /live` (`web/live.html`, embedded) with camera, Raw / AI overlay, deployment
    (from running branches), Start/Stop. Corner-bracket boxes drawn in video pixel space, the same
    style as the frontend. Linked from the settings page header.
  - **Signalling:** over this server, not the backend. `GET /api/live/stream` is an SSE stream
    that owns one session: it starts the native preview (RTSP or MVS, raw/ai) and relays
    `offer`/`ice`/`overlay`/`state`. The session stops when the request ends (tab closed, reload,
    network drop). Start-up errors arrive as a `failure` event, because EventSource cannot read
    error bodies and would otherwise auto-reconnect into a new session.
  - **Browser → Edge:** `POST /api/live/sessions/{id}/signals` (answer / ice). Chromium mDNS host
    candidates are rewritten to the client's LAN address; loopback, i.e. a tunnelled page, is left
    alone.
  - **Media:** runtime → browser directly (WebRTC), unchanged native path, one offer per session.
  - **Access (user decision, same day):** the monitor needs no login; only configuration does.
    `isPublicMonitorPath` exempts only clean `/live` and `/api/live/*` paths. The monitor exposes
    video and camera/deployment keys, never credentials, and cannot change the device. At most 2
    views at once. An encoded traversal (`/api/live/%2e%2e/config`) passed a plain prefix check
    and reached `GET /` (settings shell) in a test. Now exempt paths must have no `RawPath` and be
    already clean. `TestWebAuthExemptsOnlyTheLiveMonitor` covers public vs protected routes and
    both traversal forms. Checked on the Edge: `/live` and `/api/live/cameras` → 200;
    `/`, `/api/config`, `/api/status` and the traversal → 401.
- **Verification:** `go vet`, `go test ./...` pass. New tests
  `TestReplaceMDNSCandidateUsesClientAddress`, `TestLocalLiveRegistryLimitsConcurrentViews`,
  `TestLocalLiveStreamReportsStartupFailureAsEvent` (mutation-checked: returning a JSON error
  turns it red) and `TestLocalLiveSignalRejectsUnknownSession`. Installed on edge-8gb-tl5 (agent
  `25c965b6…`); the deployment resumed after restart. **Not yet verified in a browser** (needs
  the local UI password).
- **Browser check (user, same day):** smooth stream, AI boxes active. The video sat below a
  leftover "Select a camera" placeholder, because `.empty{display:grid}` overrode the `hidden`
  attribute. Fixed with `[hidden]{display:none !important}`. Confirmed by rendering the page with
  and without the rule (headless Chrome).
- Version: `platform_version` 0.1.31→0.1.33, `edge_agent` 1.9.28→1.9.30 (agent `44e857e4…`).

### 2026-09-29 (Edge display — dashboards rendered on the Edge from a 3 h local store) — In Progress

- **Direction (user, 2026-09-29):** the frontend dashboard is designed as usual, and a
  dashboard can be shown on the Edge. The Edge renders it from its own events, kept **3 hours**
  and then deleted. Events are still delivered to the backend unchanged. Defaults taken: a normal
  dashboard with a "Show on Edge" option; snapshots kept on the Edge as thumbnails.
- **Plan:**
  1. Edge local event store — every spool record the dispatcher reads (DeepStream and Python,
     also while offline); 3 h retention on disk + memory; query API (count/sum/avg/min/max/
     distinct, group by field or minute buckets, latest N); thumbnails of claimed snapshots.
     `persistence_mode=none` events keep no payload locally either (counts only), matching the
     backend.
  2. ai-service: `definition.edge_display` (enabled + edge ids) and `GET /v1/edge/dashboards` for
     the authenticated Edge's project. frontend-v2: a "Show on Edge" toggle and a `live` widget
     type (placeholder in the frontend).
  3. Edge `/display`: pulls and caches the layout, renders widgets from the local store; `live`
     reuses the local WebRTC view. Public like `/live`.
- **Delivered 2026-09-29 (steps 1–3, pending backend/frontend rollout):**
  1. **Local store:** `local_events.go` keeps 1-min JSONL segments + memory, 3 h, ≤100k events,
     payload ≤16 KiB. It is fed by `dispatchEventBatch` before any delivery decision, so
     undelivered events show while offline. `persistence_mode=none` keeps no payload (checked on
     disk). 320 px thumbnails of claimed snapshots. Analytics mirrors the backend semantics
     (event_type/camera_key/payload.* fields, eq/ne/contains, count/sum/avg/min/max/distinct,
     group by field or minute/5min/15min/hour). Verified on edge-8gb-tl5 with real OCR events
     (payload `text`, thumbnails written).
  2. **ai-service:** `domain.ShownOnEdge`, `definition.edge_display` validation (≤50 edge ids)
     and `GET /v1/edge/dashboards` (Edge token; the Edge's assigned project only; filtered to
     dashboards marked for it). **frontend-v2:** "Show on Edge" dropdown (toggle + Edge picks)
     and a `live` widget type (camera + Raw/AI; placeholder in the frontend).
  3. **Edge `/display` (public):**
     - **Layouts:** pulled every 30 s and cached to `local-events/dashboards.json`; the last good
       layout is kept on outage ("offline — last layout" badge).
     - **Widgets:** kpi/line/bar/pie (SVG), table (payload columns + snapshot thumbnails),
       latest_evidence, and live (local WebRTC, AI when a branch runs, auto-reconnect), refreshed
       every 5 s.
     - **Ranges:** longer ranges and day/week/month buckets collapse to the 3 h window / hour.
     - **Viewers:** the local viewer limit is raised to 4.
  - **Verification:**
    - Tests: edge-agent `go test ./...` with new store/dispatcher/display/auth tests. The
      offline-record, persistence-none and outage-cache tests are mutation-checked. ai-service
      `go test ./...` passes, including `TestShownOnEdge` and edge_display validation.
      frontend-v2 `tsc`, eslint and `npm run build` pass.
    - On the Edge: `/display` and `/api/display/*` → 200 without login, `/api/config` → 401;
      analytics KPI 13 over real events.
  - **Pending:** ai-service/frontend images (Docker Desktop was not running) and rollout, then an
    end-to-end check with a dashboard marked "Show on Edge". Thumbnails are 320 px, so zoom shows
    the thumbnail. Object crop/video are not kept locally.
- **Widget check 2026-09-29 (all widget types on `/display`, real Edge data):**
  - **Data:** 19 checks compare every widget query in the frontend's saved format against
    ground truth computed from the raw segment files on the Edge (230 events). All pass:
    kpi count/sum/avg/min/max/distinct; filters contains/eq/ne (incl. a number field vs a
    string value); a missing event type = 0; bar/pie group by payload field; line by hour; the
    day bucket collapses to hour; 1 h range; table newest-first with payload columns;
    thumbnails are JPEG. Encoded thumbnail traversal is refused (401).
  - **Rendering:** headless Chrome with a dashboard holding every type showed all correct.
    Fixed: the line chart's end labels were clipped; first/last now anchor inward.
  - **Live widget:** confirmed from the user's session (AI mode, 2 min, stopped when the page
    closed).
  - **Limits:** latest_evidence upscales the 320 px thumbnail (readable, not sharp).

### 2026-09-30 (Workflow secret bindings + HTTP tool OAuth2 client credentials) — In Progress

- **Direction (user, 2026-09-30):** implement `docs/prompts/http-tool-oauth2-client-credentials.md`.
  Tracing found a contract conflict: `${KEY}` secret bindings were **never resolved anywhere**. The
  Deploy dialog sent `secret_bindings: {}`, AI Service stored the column without using it, and the
  Edge had no substitution step. So `auth_header: "Bearer ${X}"` reached APIs as literal text.
  The user chose to build real secret-binding resolution first (option 1).
- **Delivered (source):** design in `docs/decisions/008-workflow-secret-bindings.md`.
  - **ai-service:** `pkg/secretbox` seals bindings with AES-256-GCM (`WORKFLOW_SECRET_KEY`, AAD =
    project/Edge/version). `createDeployment` requires exactly the version's referenced keys and the
    Edge capability `workflow_secret_bindings_v1`. New `GET /v1/edge/deployments/{id}/secrets` serves
    values to the owning Edge only (`no-store`). Draft save/publish reject a plaintext
    `oauth_client_secret` or unknown `auth_type`. The HTTP tool schema lists the auth fields.
  - **edge-agent:** reports the feature and fetches secrets only when the merged definition
    references `${KEY}`. Values are passed to the Python process (plain and DeepStream metadata)
    via `AI_WORKFLOW_SECRETS`, never to the on-disk script, the manifest, or the native child. The
    values survive rollback relaunch. A missing value fails with `secret_binding_failed`, naming
    the key.
  - **python_tools:** `configure_workflow()` substitutes `${KEY}` and removes the variable from
    `os.environ`. The HTTP tool adds `auth_type: oauth2_client_credentials`: an in-memory
    per-tool token cache, single-flight renewal, renewal at `min(60 s, expires_in/2)` before
    expiry, one retry on 401 only, and a 5 s failure cooldown against the IAM rate limit. Token
    errors carry the tool key and HTTP status or error type only. The urllib fallback reuses the
    POST TLS/proxy policy (moved into `_urllib_open`). Header mode is unchanged.
  - **frontend:** first built in the MUI `frontend/`, then (same day, user direction: "v1 is no
    longer used — do it in v2 and delete v1") moved to **`frontend-v2`**:
    - new `HttpConfig` node editor with an auth-type select and OAuth fields;
    - `lib/workflowEditor/httpAuth.ts` for mode switching and inline validation;
    - `lib/workflowEditor/secretBindings.ts` for `${KEY}` detection;
    - `DeployDialog` asks for one masked value per referenced key and clears the values when the
      dialog closes (Cancel, Esc, backdrop) or the deploy succeeds.
  - **ai-service follow-up:** v2 relies on server validation. `validateWorkflowGraph` therefore now
    also requires complete OAuth fields at validate/publish (`validateHTTPToolConfig`). The
    `auth_type` schema default was dropped, since v2 seeds schema defaults and every existing HTTP
    node would otherwise show as unsaved.
- **Verification:**
  - ai-service `go build`/`go vet`/`go test ./...` pass, incl. new secretbox, usecase and handler
    tests.
  - edge-agent `go vet`, `go build`, linux/arm64 build pass. `go test ./...` passes except the
    pre-existing `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk`, which fails identically
    on an untouched HEAD worktree on Windows.
  - python_tools `pytest` 49 passed. Mutation checks each turned a test red: no single-flight lock,
    retrying 403, and no renewal margin.
  - frontend-v2: `tsc`, eslint (changed files), `npm run build` pass. `npm test` (new script, `tsx`
    dev dependency resolved from npmmirror): 6/6 `httpAuth.test.ts` pass. ai-service handler tests
    incl. `TestValidateHTTPToolConfigRequiresCompleteOAuthAtPublish` pass.
- **Deployed 2026-09-30 (user: "commit, push and deploy frontend"; order ai-service → frontend
  chosen by the user):**
  - **ai-service** `ai-service:1.10.23-secret-bindings` on 192.168.100.5, via `docker save | ssh
    docker load` (registry push still 503).
    - `.env` backed up to `.env.bak-1.10.22`. `WORKFLOW_SECRET_KEY` was generated on the host
      (`/dev/urandom`) and never left it. **Losing it makes sealed bindings unreadable, so keep
      `.env` backups.**
    - Only the `ai-service` container was recreated. No migration.
    - Checks: running, 0 restarts, no "WORKFLOW_SECRET_KEY is not set" log line. Gateway `/health`
      200. `GET /v1/edge/deployments/{id}/secrets` returns 401 without a token and with a bad token.
  - **frontend-v2** `ai-frontend-v2:1.0.12-secret-bindings` on 192.168.100.6:3002.
    - Compose backed up to `docker-compose.yml.bak-1.0.11`.
    - Checks: healthy after 7 s, local `/` 200, gateway `/` 200, and the gateway serves the chunk
      containing the new HTTP editor ("OAuth2 client credentials").
  - **edge-agent 1.9.32 on `edge-8gb-tl5` (192.168.98.245)**, 2026-09-30 15:30.
    - Built with the `deploy.ps1` flags (sha256 `e81f2d4a…`) and uploaded over the `edge` SSH key.
      The user ran `deploy/install-edge-1.9.32.sh` with sudo; it checks the checksum, backs up to
      `edge-agent.bak.20260930153020`, and rolls back if unhealthy.
    - Checks: service active, NRestarts 0. The single-ingest branch reattached. One MVS "camera open
      failed; retrying" while the old process released the camera, then parser calls resumed. DB:
      `app_version=1.9.32`, `features=["workflow_secret_bindings_v1"]`, deployment `running` 2/2 with
      no `last_error`.
    - Separately, events had stopped at 11:58, before any of this work. The Edge log shows the
      detector's last object at 11:55:55 and `objects=0` in every frame since 12:00 (max_conf ≤ 0.26),
      with the camera healthy at 52 fps. The pipeline is alive but sees nothing; the line or camera
      view needs checking on site.
- **Not verified / left:**
  - No real-device or real-IAM run yet: the Threadline check (`GET
    /api/v1/machines/01/sizemark-ocr` 200, >15 min without action, wrong secret → clear error) is
    for a human. It needs `WORKFLOW_SECRET_KEY` on AI Service, edge-agent 1.9.32 on the Edge, and a
    redeploy with the binding.
  - `mcp-server` still sends no secret values; the API rejects its deploys of secret-using
    Workflows, naming the missing keys.
  - The v2 HTTP editor and secret fields have not been clicked through in a browser.
  - Values must be re-entered on every deploy. There is no key rotation or re-encryption tool yet.
  - Published versions that already hold a literal `${KEY}` fail on an upgraded Edge until
    redeployed with a value.
- Version: `platform_version` 0.1.34→0.1.35, `ai_service` 0.1.9→0.1.10, `edge_agent`
  1.9.31→1.9.32, `frontend` 0.1.3→0.1.10. `components.frontend` now tracks
  `frontend-v2/package.json`, which was 0.1.9.

### 2026-10-02 (YOLO tasks beyond detection: annotation → training → Edge) — Planned

- **Direction (user, 2026-10-02):** plan annotation and training for every task Ultralytics YOLO26
  supports (https://docs.ultralytics.com/tasks).
- **Today:** only Detection works end to end.
  - The annotation UI draws bboxes only.
  - The `polygon` column exists, but the UI never writes it, and export collapses it to a bbox.
  - The worker has `train_detect` only, and its image bundles only `yolo26n.pt`.
  - The Edge runs primary detect and secondary pose (imported `.pt`).
- **Plan:** `docs/plans/yolo-tasks.md`.
  - **Phase 0, shared foundation:**
    - typed annotation shapes;
    - a dataset task;
    - export per task, checked with Ultralytics' own dataset checks;
    - a generic `train_<task>` job;
    - bundled checkpoints per task;
    - task metadata on model versions;
    - capabilities per task.
  - **Phases:**
    1. instance segmentation (`-seg`);
    2. OBB;
    3. pose training (keypoint template);
    4. classification;
    5. semantic segmentation (`-sem`, mask brush);
    6. depth (`-depth`) — deferred until a line has a ground-truth depth sensor.
  - **Edge output rule:** masks and depth maps are summarized on the Edge (contour, area, class
    fractions, depth statistics), never shipped raw in NDJSON.
- **Pretrained path (user, 2026-10-02):** when an official YOLO26 pretrained model already does the
  job, use it as-is, with no annotation or training (Phase P).
  - Register it in the pretrained library; projects adopt it with `use-pretrained-model`.
  - The Model node gets a class filter.
  - Edge support per task comes before annotation and training.
  - Pose is already usable (COCO keypoints), so pose training moves last.
  - Depth is no longer blocked: pretrained runs without a sensor, and a sensor is needed only to
    validate or fine-tune.
- **Not in scope:** true 3D annotation (Ultralytics has no 3D task) and video tracking as a training
  task.
- **Open decisions:** the phase order, the checkpoint sizes to bundle, and one task per dataset
  versus several.

### 2026-10-02 (Image Measure node: center-line distance) — In Progress

- **Phases 1–4 implemented 2026-10-02; Phase 5 (device) pending.** Nothing committed, pushed,
  deployed or installed. Versions: `edge_agent` 1.9.35, `ai_service` 0.1.13, `frontend` 0.1.11
  (`package.json` too), `platform_version` 0.1.39.
- **Decisions taken with the user** (recorded as ADR 009 amendments):
  - plain C++17 instead of OpenCV;
  - reference models are the primary detect model or a secondary pose model only (secondary
    detect models emit no frame metadata today).
- **Trace findings:**
  - GigE host BGR frames are kept by PTS for snapshots (`host_frames`, 12 frames); measurements
    use an exact PTS match only.
  - Frame NDJSON is emitted in `emit_primary_metadata` and `emit_pose_metadata`
    (`inference_pose.ipp`), and the payload reaches Python verbatim.
  - Pose people are in the 640×640 letterboxed network space. The measure path removes the
    letterbox; the existing `models.<pose>.people` bboxes do not (pre-existing, unchanged).
  - The dry run is Go (`syntheticEvents`); the harness only runs it.
- **Delivered:**
  1. **Native:**
     - `src/measure/line_distance.hpp`: ridge, 16 strips, relative peak, parabola, robust start
       (median pairwise slope), 6 px rejection, LS refit, tilt gate, row and groups, the 3 scale
       methods, budget.
     - `measure_node.ipp`: `add_branch` `measures[]` parsing; exact-PTS host frame; payload
       `measurements` on the reference model's frame events.
     - Flags: `--features`, `--self-test-measure`, `--measure-payload-sample`.
     - Portable `ai-measure-self-test` CMake target; `tools/verify_measure.sh` for the device.
  2. **Edge Agent:**
     - manifest and topology `measures[]`, `add_branch.measures`, re-checked at compile;
     - `image_measure_v1` reported only under v2 when the runtime's `--features` lists it;
     - the v1 runtime refuses Measure nodes;
     - `event.measurements` is `None` when absent.
  3. **ai-service:**
     - `measure` in `toolRegistry`;
     - `validateMeasureNodes`;
     - deploy gate `deploymentFeatureProblem` (also now holds the secret-binding gate);
     - LogicContext `measures`, prompt section, contract checks for `event.measurements`;
     - dry-run measurements (found / failed / skipped);
     - harness `measurements` → `None`.
  4. **frontend-v2:**
     - `MeasureConfig` and `MeasureRoiEditor`;
     - `CameraFrameCanvas` extracted from `ZoneEditor` (shared frame controls and polygon);
     - `lib/workflowEditor/measureConfig.ts` with tests;
     - Ruler icon; Logic context panel row.
- **Verification (2026-10-02, this PC):**
  - **Native self-test** (gcc 13, `-Wall -Wextra -Wpedantic -Werror`): 15/15 pass.
    - Line position error 0.004 / 0.008 / 0.054 px at 0 / 1 / 3°.
    - The orange line and glare are ignored.
    - `found=false` for: no line, blue cast, tilt, line in less than half the strips, no
      reference, budget.
    - Groups split 3/2/4; vertical line correct.
    - Mean time 3.7–3.8 ms per call on a 1600×300 ROI (x86, Docker).
  - **Full `ingest_manager.cpp`** compiled warning-free against GStreamer/json-glib with stub
    DeepStream headers, linked, and run for `--features`, `--self-test-measure` and
    `--measure-payload-sample`. Its output is `edge-agent/testdata/measure_payload_sample.json`,
    which the Go round-trip test feeds through `parseIngestStatusLine` → sink → Python `main`.
  - **edge-agent:**
    - `go build`, `go vet`, linux/arm64 build: pass;
    - `go test`: all pass except the pre-existing `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk`,
      which also fails on a clean HEAD worktree;
    - `python_tools`: 55 passed.
  - **ai-service:** `go build`, `go vet`, `go test ./...` all pass.
  - **frontend-v2:** `tsc`, eslint, `npm run build`, `npm test` (12) pass. The editor was not
    exercised in a browser.
  - **Mutation runs** (rule.md 1), each restored after:
    - native 6/6 red: saturation gate, LS start, tilt, half-strip rule, budget, relative peak;
    - edge-agent 6/6 red;
    - ai-service 8/8 red;
    - frontend 2/2 red.
    - Two initially stayed green and gained tests: the half-strip rule, and the harness
      `None`-on-zone-event.
- **On `edge-8gb-tl5` (192.168.98.245), 2026-10-02 08:48, built in `/tmp/ai-runtime-measure`, not
  installed:**
  - CMake build with `HAVE_MVS`, `nice -n 19 -j2`, no warnings; `ldd` resolves everything.
  - `--features` → `image_measure_v1`. The installed runtime prints usage for `--features`, so
    the 1.9.35 agent would correctly not advertise the capability with it.
  - `--self-test-measure` 15/15 pass with the same position errors as x86. Mean time 8.3 ms per
    call (1600×300 ROI) on the Orin while sizemark keeps running. Pose-parser and fatal-error
    self-tests pass.
  - `--measure-payload-sample` is byte-identical to `edge-agent/testdata/measure_payload_sample.json`.
  - Runtime sha256 `f4edeaa8…`. edge-agent 1.9.35 built with the `deploy.ps1` flags, sha256
    `067fbdfe…`, uploaded to `/tmp/edge-agent-1.9.35`. Installer `deploy/install-edge-1.9.35.sh`
    (also at `/tmp/install-edge-1.9.35.sh`) checks both checksums, runs the self-tests, backs up
    both binaries and rolls back if unhealthy. It needs the user's sudo.
- **Installed by the user 2026-10-02 08:53:38** (`install-edge-1.9.35.sh`, backups
  `/var/backups/edge-1.9.35-EXTpw8PA`).
  - Checksums OK; service active with NRestarts 0.
  - The sizemark branch reattached, with one expected MVS "camera open failed; retrying".
  - Inference detects 8–9 characters per frame, and AI preview works.
  - The backend heartbeat lists `["workflow_secret_bindings_v1", "image_measure_v1"]`.
  - 48 events in the last 15 min; the newest has `occurred_at` 08:54:25, after the restart.
- **Deployed 2026-10-02 (user request):**
  - **ai-service** `ai-service:1.10.26-image-measure` on 192.168.100.5.
    - Image was `1.10.25-logic-repair`; `.env` backed up to `.env.bak-1.10.25-logic-repair`.
    - Checks: health 200, live gateway traffic 200, OpenAPI lists `measure`.
  - **frontend-v2** `ai-frontend-v2:1.0.13-image-measure` on 192.168.100.6:3002.
    - Compose backed up to `docker-compose.yml.bak-1.0.12`.
    - Checks: healthy; local `/` 200 and gateway `/` 200. The gateway serves the chunk with the
      Measure ROI editor ("Middle band", "line search ROI").
  - Not yet exercised in the browser.
- **Not verified (needs the live run):**
  - exact-PTS hit rate against the 12-frame host ring at 52 fps (`reason: "no_frame"` would show
    it);
  - CPU time on the Orin;
  - accuracy against physical measurements;
  - the pose letterbox mapping.
- **Phase 5 (pending, needs the user and tyres):**
  - build and install edge-agent 1.9.35 with the runtime on `edge-8gb-tl5`, then run
    `tools/verify_measure.sh`;
  - add a Measure node to the sizemark Workflow (groups 3) and deploy;
  - compare `distance_mm` with 5–10 tyres measured by ruler or vernier, and calibrate
    `reference_height_mm`;
  - enter the tolerance in the logic.

- **Direction (user, 2026-10-02):**
  - measure the distance from the white center line to the sizemark text, using the **center** of
    the text;
  - pass/fail tolerance lives in Workflow logic;
  - the node takes the inputs it needs and **outputs the computed distance in metadata**;
  - it lets the user select the reference model node, with multi-model support;
  - it is a general OpenCV-backed node with more operations later;
  - no camera-to-object distance input (scale comes from the reference height).
- **Design:** `docs/decisions/009-image-measure-node.md`.
  - A `measure` tool node runs in the native runtime with fixed operations, never user OpenCV code.
  - The first operation is `line_distance`.
  - Output goes to `event.measurements["<node_key>"]`.
- **Evidence:** prototype on 40 real snapshots (`docs/prototypes/center-line/`). The line was found
  39/40 with a fit residual of 0.1–0.3 px. Tilt is 0.6–1.1°, so distances are perpendicular. The
  line moves ±20 px between tyres. A blue-cast image must yield `found=false`.
- **Phases:**
  1. **Native `line_distance`** (`edge-agent/deepstream-runtime`):
     - link OpenCV 4.8 core/imgproc (CPU);
     - run on GigE host BGR frames (`camera_types.ipp`, `evidence_snapshot.ipp`) within the ROI;
     - use the selected model's boxes from the same frame (`inference_pose.ipp`);
     - add `every_n_frames` and a per-frame time budget;
     - self-tests driven by the prototype images' expectations.
  2. **Contract:** manifest `measures[]` (`deepstream_manifest.go`) and the frame NDJSON
     `measurements` (`ingest_manager.go`, `python_metadata_filter.go`, Python event access).
     Heartbeat capability `image_measure_v1`.
  3. **ai-service:**
     - `measure` in `toolRegistry`;
     - config validation (camera, ROI, reference model exists, class subset, scale method);
     - capability gate at deploy;
     - LogicContext/prompt describes `measurements` (`quicksetup/context.go`, `prompt.go`,
       `contract.go`);
     - the dry-run harness emits synthetic measurements (`dryrun_harness.py`).
  4. **frontend-v2:** `MeasureConfig` editor (operation select, ROI via `ZoneEditor`, model + class
     select, scale inputs).
  5. **On the device:** run on `edge-8gb-tl5`. Compare `distance_mm` with 5–10 tyres measured
     physically, calibrate `H_mm`, and target about ±0.3 mm. Measure CPU time per frame at 52 fps.
  6. **Later:** RTSP/NVMM cameras (CPU copy of ROI); more operations (gap width, edge position,
     colour check, blob, template match, circle, angle, QR, image quality).
- **User inputs are node fields, not blockers** (user, 2026-10-02: nothing is measured yet):
  - `reference_height_mm` has no default. While it is empty, the node emits `distance_px` and
    sets `distance_mm` to null.
  - `center_mode` is `row` (default) or `groups` with `group_count` (split at the widest gaps,
    per-group results).
  - The OK tolerance goes in Workflow logic later.
- **Handoff prompt for a fresh session:** `docs/prompts/image-measure-node.md`.
- **More operations:** the Image Measure plan is `docs/plans/image-measure.md` (Phase 1 plain C++
  ops, Phase 2 OpenCV ops; user, 2026-10-02). It is tracked there, not in this file.

### 2026-10-01 (sizemark Workflow end to end on edge-8gb-tl5) — In Progress

- **Working end to end (version 9, edge-agent 1.9.34):** OCR read → 3 groups → `GET
  /api/v1/machines/05/sizemark-ocr` 200 → compare → IoT gateway write → Event with snapshot. A
  correct reading (`5D1 / Q7 / 2702` = spec) was recorded at 16:05:54.
- **IoT gateway findings:**
  - The sizemark KEPServer is `Sizemark_OCR` on `10.88.63.4:39320` (host `SRT88DELL7020`).
    `10.88.54.2` (`SRT88HP400G9`, used by `chemical-out`) is a different server.
  - It is HTTPS-only with a self-signed, weak-key certificate. This Edge sets
    `AI_HTTP_TOOL_ALLOW_INSECURE_TLS=1` in `/etc/edge-agent/edge-agent.env`; every insecure send
    is logged.
  - Write Endpoint and anonymous access were enabled, then the user granted tag permissions.
  - A test write of 1 (user-approved) returned `s: true`, and five reads returned `v = 1`.
  - KEPServer answers HTTP 200 even when a tag write fails (`writeResults[].s=false,
    "Unauthorized."`). The generated `gateway_ok` checks only the HTTP status, so it reported true
    while writes were unauthorized.
- **Known issue, owner's decision (user, 2026-10-01: fix in the model):** OCR confuses `5`/`3` and
  misses `Q`. A correct tyre logged NG three times before the correct reading (`3D1 / 7 / 2702`).
  Now that writes land in the PLC, those become real NG signals until the model is retrained.
- **Left:**
  - retrain the OCR model (5/3/Q);
  - optionally make `gateway_ok` require `writeResults[].s` (prompt line drafted in chat);
  - IT DNS records for `*.dxfa.srt`;
  - a proper certificate for the KEPServer REST server;
  - rotate the `fk_` API key, which appeared in chat.

### 2026-10-01 (sizemark Workflow live on edge-8gb-tl5: 401s traced) — In Progress

- **State:** the user installed edge-agent 1.9.33 and deployed the generated Workflow (version 7,
  then 8). The logic ran but every API call ended UNKNOWN.
- **Causes, in order:**
  1. **DNS:** the Edge had no DNS for `backend.dxfa.srt`; only `ai.dxfa.srt` was in `/etc/hosts`.
     The user added `192.168.100.9  backend.dxfa.srt`. TLS verifies and `/health/live` returns 200.
  2. **Scheme:** the gateway (`nginx.gateway.prod.conf`, `map $http_authorization $is_apikey`)
     exchanges an `fk_` key with IAM only when it is sent as `Authorization: ApiKey fk_…`. `Bearer`
     forwards it to Threadline, which rejects it. Tested from the Edge, key passed on stdin:
     `ApiKey` → 200 with group1..3, `Bearer` → 401. The user changed `http-1` to
     `ApiKey ${BACKEND_API_KEY}` (version 8).
  3. **`tools.http.get` without httpx sent no Authorization header in header mode** (a pre-existing
     fallback bug; POST was fine). The gateway logged 401 with 174-byte bodies, which matches
     `AUTH_TOKEN_MISSING` by length. Fixed in edge-agent **1.9.34**: the GET fallback goes through
     `_send_with_auth`. `test_header_mode_get_and_post_send_auth_header` fails against 1.9.33
     (`[None, 'ApiKey fk_test']`). 55 Python tests pass.
- **Note:** the gateway clock runs about 3 min 20 s behind the Edge. Correlate gateway logs with
  that offset.
- **Left:**
  - the user installs 1.9.34 (`/tmp/install-edge-1.9.34.sh`, sha256 `edfffa03…`);
  - verify a 200 GET, an OK/NG result and the gateway POST in the logs;
  - IT should add DNS records for `*.dxfa.srt` instead of per-Edge `/etc/hosts` entries;
  - the API key appeared in chat in full and should be rotated.

### 2026-10-01 (Logic Generator still failing; tools.http fallback contract) — In Progress

- **Problem (user, after 1.10.24):** Generate Code still failed.
- **Reproduced:** ran the service's own generation loop against qwen3.8 with the real
  `sizemark-ocr-tl5` draft and the sandbox dry run, via a test binary on 192.168.100.5 so the API
  key stayed on the host. Every failure was a code check, not JSON:
  - `range(cut1 + 1)` index slicing, and `range(3)`;
  - `getattr(resp, "status_code", None)`;
  - the generic repair message made qwen return the same code.
- **Found on the Edge:** the metadata runner's system `python3` has **no httpx**. The `tools.http`
  urllib fallback returned raw `bytes`, while the system prompt and the dry run promise a response
  with `status_code`/`json()`. Generated code that passes every check would therefore crash on the
  Edge. qwen's `getattr` was defending against exactly this.
- **Changes:**
  - **ai-service** (`ai_service` 0.1.12):
    - per-failure repair instructions (`repairInstruction`), e.g. slices instead of
      `range(cut1 + 1)`, `resp.status_code` instead of `getattr`, nested def → module level;
    - the system prompt states the HTTP response contract;
    - `range` with integer literals ≤ 999 is allowed.
  - **edge-agent** (`edge_agent` 1.9.33): without httpx, `tools.http.get/post` return
    `HTTPResponse` — a `bytes` subclass, so old callers keep working — with `status_code`,
    `headers`, `content`, `text`, `json()` and `raise_for_status()`. HTTP error statuses are
    returned, not raised, as in httpx. Network and TLS errors still raise; OAuth 401 renewal works
    on this path. `chemical-out` only calls `post` and ignores the result, so it is unaffected.
  - **Prompt 3:** `gateway_ok` only on 2xx; the 10 s window applies only to the same reading; no
    confidence filter in code.
- **Verification:**
  - ai-service `go test ./...` pass, with new tests for the repair hints, the HTTP contract line
    and literal ranges.
  - python_tools 54 pass, including 5 new fallback tests. Mutation check: the old bytes-returning
    fallback fails 4 of them.
  - edge-agent: only the known pre-existing local-events failure.
  - Live (real loop, real draft, dry run): updated prompt 3 → **3/3 pass on the first attempt**,
    ~20 s each. Read against the criteria, runs 2 and 3 are correct on every point. Run 1 never
    re-checks an identical reading. Since consecutive tyres of the same spec share a sizemark, the
    open question is how the logic should tell that a new tyre has arrived.
- **Left:**
  - deploy ai-service 1.10.25;
  - install edge-agent 1.9.33 on 192.168.98.245 (uploaded, sha256 `d817be1d…`, needs the user's
    sudo);
  - a Generate Code run in the UI.

### 2026-10-01 (Logic Generator: helper functions and bounded range) — In Progress

- **Problem (user, 2026-10-01):** Generate Code with the sizemark prompt
  (`docs/prompts/logic-generator-qwen-test.md`, test 3) failed with "model response was not a JSON
  object". Replaying the request against qwen3.8 (same settings: max_tokens 2048, JSON mode,
  thinking off) showed the replies were **not** truncated (1.1–1.5k tokens, `finish_reason=stop`).
  qwen kept breaking two code rules: helper functions (5/5 replies) and, after repair, `range`
  index loops (3/3). With only 2 attempts that never passes. The exact production "not a JSON
  object" reply was not reproduced; the service does not log raw replies.
- **Change (user: "allow functions, but main(event) must exist"):**
  - `functionDefinitionError` allows up to 8 module-level plain `def` helpers next to the required
    `def main(event):`. It rejects `class`, `async def`, nested `def` (the old column-0 check never
    caught those), duplicate names, and direct or mutual recursion.
  - `range` is allowed only as `range(len(x))`, `range(len(x) - N)`, `range(N, len(x))` or
    `range(N, len(x) - N)`, all bounded by the list length. Any other `range` stays rejected.
  - The system prompt rules say both.
- **Verification:**
  - `go build`/`go vet`/`go test ./...` pass. New tests for helpers, the forbidden definitions,
    recursion and the range forms. Mutation-checked: disabling cycle detection, or the range
    allowance, turns them red.
  - Live: the unchanged test-3 prompt with the new rules → **4/4 qwen replies pass the code
    check**, versus 0/8 before.
- **Deployed 2026-10-01:** `ai-service:1.10.24-logic-helpers` on 192.168.100.5.
  - `.env` backed up as `.env.bak-1.10.23`; only the image changed.
  - Checks: running, 0 restarts, local and gateway `/health` 200, `WORKFLOW_SECRET_KEY` still
    loaded.
  - Commit `20e4d99` is pushed to `origin`. The gitea push failed on authentication, so it must be
    pushed by the user.
- **Left:** a full Generate Code run in the UI. The contract check and sandbox dry run of these
  replies only run in the service. Raw replies are still not logged on failure.

### 2026-09-30 (retire and delete the MUI `frontend/`) — Completed

- **Direction (user, 2026-09-30):** "We don't use v1 anymore. Do it in v2 and delete v1."
  Production has served `frontend-v2` since the 2026-09-17 cutover. This supersedes the Phase 14
  note that v1 is kept as a fallback, and answers the open "delete or archive `frontend/`"
  question: delete. Git history keeps it.
- **Checked before deleting (read-only):**
  - Gateway `upstream frontend` → `192.168.100.6:3002`; nothing routes to v1.
  - On the host, `ai-frontend-v2:1.0.11-edge-display` is healthy on 3002 and the v1
    `ai-frontend:1.11.3-stop-deployment` still runs on 3001.
- **Delivered:**
  - **Removed:** `frontend/` (187 files); `.gitea/workflows/deploy-frontend.yml` and
    `deploy/frontend-cd/`, which only built v1's `Dockerfile.runtime`/`server.ts`; the v1
    `frontend` service in `ai-service/docker-compose.prod.yml`; v1 `.gitignore` lines.
  - **Retargeted to `frontend-v2`:**
    - CI: Node 22; build → `tsc` → lint → `npm test`; version check against
      `frontend-v2/package.json`.
    - Dependabot.
    - `deploy.ps1`: image `ai-frontend-v2`, context `frontend-v2`, uploads the new
      `deploy/frontend-v2/docker-compose.yml`, which mirrors the host file with an
      `FRONTEND_IMAGE` variable. Health check on :3002.
    - `config.example.psd1` and local `config.psd1` → `/home/jmadmin/ai-frontend-v2-cd`.
  - **Docs:** `CLAUDE.md`, `AGENTS.md`, `ARCHITECTURE.md`, `README.md`, `frontend-v2/CLAUDE.md`
    (now the only frontend guide, with the Workflow secret rules carried over), `frontend-v2/README.md`,
    `deploy/README.md`.
- **Verification:**
  - `deploy.ps1` parses. The dry run `-Component frontend -SkipBuild -SkipPush` prints the scp to
    `ai-frontend-v2-cd` and `compose up frontend-v2` with `ai-frontend-v2:0.1.10`.
  - frontend-v2 `npm run build`, `tsc`, and `npm test` pass.
- **Not done (needs a decision):** the v1 `ai-frontend` container on `192.168.100.6:3001` is still
  running. Stopping it is a production change and was not done. Historical plan entries that mention
  `frontend/` paths are left as history.

### 2026-10-07 (frontend-v2 — per-epoch learning curve; Workflow editor undo/redo + autosave) — Completed (browser check pending)

- **Request:** "ปิดข้อ 2" — the frontend-only items from the frontend-v2 gap summary (user picked
  frontend-only over AL-01, Phase 8 Run/Stop and Phase 9 alerts, which need backend/Edge work).
- **Shared data table:** already delivered 2026-09-15 (`components/ui/DataTable.tsx`); the
  "still deferred" note in the Project Members entry was stale. No change.
- **Per-epoch learning curve (Model Versions):** each row in "Training runs" has a Curve button
  that expands two charts from `GET /v1/jobs/{id}/metrics` — validation quality (mAP50, mAP50-95,
  precision, recall, 0–100 %) and loss (train loss, val box loss). Keys match what
  `ai-worker` `train_yolo.on_train_epoch_end` reports. Polls every 5 s while the job is
  queued/running, one fetch otherwise; loading, error and "no metrics / waiting for first epoch"
  states. Colors are theme tokens (`var(--color-*)`). New: `lib/metrics.ts` (pure
  `decodeMetrics` moved out of `modelsApi.ts`, which re-exports it; `toLearningCurve` normalizes
  rows — epoch from the row or the snapshot, sort, last-wins on a repeated epoch, drop rows with no
  plottable number), `hooks/useJobMetrics.ts`, `components/projects/models/LearningCurveChart.tsx`.
- **Workflow editor undo/redo:** toolbar Undo/Redo buttons plus Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z and
  Ctrl+Y (shortcuts skipped inside inputs/textarea/select and Monaco, which keep native undo).
  Covers node add/remove/config, `main.py`, and the extra-logic text; same-target edits within
  1 s collapse into one step; 100 steps max; history resets on load. Saving is not an undo step.
  New pure `lib/workflowEditor/editHistory.ts`; wired into `useWorkflowEditor` through a
  `checkpoint(key)` call in each mutator; `hooks/useUndoRedoShortcuts.ts`.
- **Autosave:** toolbar toggle, **off by default** (per-node Save deliberately leaves other nodes'
  edits unsaved; autosave saves the whole draft), remembered per browser. Saves 3 s after the last
  edit through the normal optimistic-lock `save()`. A failed save (e.g. 409) is not retried for the
  same draft, only after another edit. `hooks/useAutosave.ts`.
- **Verification:** `npm test` 20/20 (8 new: `lib/metrics.test.ts`,
  `lib/workflowEditor/editHistory.test.ts`); each new test file was made to fail on purpose
  (dropping the empty-row filter; disabling coalescing; not pushing to redo on undo) and reported
  the failure. `npx tsc --noEmit`, `eslint` on touched paths, and `npm run build` pass.
- **Not verified:** no browser run against the real backend (no login available in this session) —
  chart rendering in both themes, Monaco/undo interaction, and autosave against a real 409 are
  unchecked. Deployed 2026-10-07 in `ai-frontend-v2:1.0.14-label-stats` (see the label-counts entry).
- **Version:** `frontend` 0.1.11→0.1.12, `platform_version` 0.1.39→0.1.40.

### 2026-10-07 (annotation page — object counts per label) — Completed (browser check pending)

- **Request:** "หน้า Annotation ให้เพิ่ม จำนวนของ object ที่เรา label แล้ว" — user chose dataset-wide
  plus open-image counts (needs a backend endpoint) over open-image only.
- **ai-service:** new `GET /v1/datasets/{dataset_id}/label-stats` →
  `{data: {total_images, labeled_images, total_objects, labels: [{label_id|null, label_name, count, image_count}]}}`,
  most-used first. Read access to the dataset's project is checked the same way as
  `list-images` (404 unknown dataset, 403 no access). Layers: `domain.DatasetLabelStats`/`LabelCount`,
  `MediaRepository.DatasetLabelStats` (two parameterized queries: image totals with an `EXISTS`
  filter; `GROUP BY label_id` over `annotations JOIN images LEFT JOIN labels`), usecase pass-through,
  handler. Uses the existing `idx_annotations_image_id`/`idx_images_dataset_id` indexes; no migration.
- **frontend-v2:** "Labeled objects" card under the Annotations panel on the dataset annotation page —
  *This image* (per-label counts of the open image) and *Dataset* (`N objects · labeled/total images`,
  then every project label in palette order with object count, image count and a bar; zero-count
  labels are shown dimmed so missing classes stand out; labels deleted from the palette and
  "Unlabeled" are appended). Re-fetched after every annotation save, auto-label run, upload and
  delete. New: `lib/labelCounts.ts` (+ test), `hooks/useDatasetLabelStats.ts`,
  `components/projects/datasets/LabelCountsCard.tsx`, `getDatasetLabelStats` in `lib/imagesApi.ts`.
- **Verification:**
  - ai-service `go build ./...`, `go vet ./internal/...` pass; `go test ./...` passes except
    `usecase/quicksetup` (`TestDryRunCatchesRuntimeFailures`, `TestGenerateLogicCodeRunsTheDryRun`),
    which fail before reaching any changed code — the local sandbox Python cannot start
    (`ModuleNotFoundError: No module named 'encodings'`). Pre-existing, unrelated to this change.
  - Real SQL: a throwaway `postgres:16-alpine` with every migration applied, seeded with two datasets
    (D1: 3 images — 3 screw + 1 nut, 1 screw + 1 unlabeled, 1 empty; D2: 5 nut) and driven through the
    real `NewPostgresMediaRepo(...).DatasetLabelStats`: D1 → `total_images 3, labeled_images 2,
    total_objects 6`, screw 4/2 images, unlabeled 1/1, nut 1/1 (D2's nuts not counted); an empty
    dataset → zeros and `labels: []` (not `null`). The temporary test and container were removed.
  - frontend-v2 `npm test` 24/24 (4 new; breaking the missing-label filter made 3 fail),
    `tsc --noEmit`, eslint on touched paths, `npm run build` pass.
- **Deployed 2026-10-07:** `ai-service:1.10.27-label-stats` on 192.168.100.5 and
  `ai-frontend-v2:1.0.14-label-stats` on 192.168.100.6 (the frontend image also carries the
  learning-curve and undo/redo/autosave work above). Checked: ai-service `/health` healthy, no
  panics/errors in its log, `get-dataset-label-stats` present in `/openapi.json`, the route answers 401
  without a token both directly and via the gateway (404 would mean missing); frontend container
  healthy, gateway `/` and `/api/ai/health` 200, the new code (`label-stats`, "Hide curve") present in
  the served chunks. Rollback: `.env.bak-1.10.26` on .5, `docker-compose.yml.bak-1.0.13` on .6.
- **Not verified:** no logged-in browser run against the real backend. The handler's 403/404
  paths are not covered by an automated test (no media-handler test harness exists yet).
- **Version:** `frontend` 0.1.12→0.1.13, `ai_service` 0.1.13→0.1.14, `platform_version` 0.1.40→0.1.41.

### 2026-10-07 (frontend-v2 — Monitoring: camera assets never turned green) — Completed

- **Report:** "page /monitoring asset camera ไม่ได้รับ status มา มันไม่เขียว".
- **Cause:** the Edge heartbeat reports camera status from edge-agent `camera.go` —
  `streaming` / `connected` / `connecting` / `reconnecting` / `stalled` / `no_signal` / `configured`
  (native ingest status since 2026-09-23). `statusColor` in `lib/monitoringDiagram.ts` only knew
  `online`/`connected`, so every live camera (`streaming`) rendered neutral. Production DB
  (read-only, 2026-10-07): 2 cameras `streaming`, 2 `configured`, 3 `connected` last updated
  2026-09-14 — those three would have shown green from a heartbeat three weeks old.
- **Fix (frontend only):** `streaming` is green; `connecting`/`reconnecting`/`stalled` amber;
  `no_signal`/`offline`/`disabled` red; `configured` stays neutral. New `cameraLiveStatus`: a disabled
  camera is "disabled"; a camera whose Edge is not `online` (the registry list already marks an Edge
  offline after 90 s without heartbeat) is "offline" instead of its stale last report.
- **Verification:** `lib/monitoringDiagram.test.ts` (4 new; dropping `streaming` from the green set
  fails one), `npm test` 28/28, `tsc --noEmit`, eslint, `npm run build`.
- **Not verified:** not deployed yet; not checked in a browser.
- **Version:** `frontend` 0.1.13→0.1.14, `platform_version` 0.1.41→0.1.42.

### 2026-10-07 (frontend-v2 — Monitoring: placement guides and a nameable Custom node) — Completed

- **Request:** "เพิ่ม guide ให้วาง node ง่ายๆ ด้วย และ เพิ่ม node custom ให้ตั้งชื่อได้".
- **Alignment guides:** while one node is dragged in Edit mode, its left/center/right and
  top/middle/bottom snap onto any other node's within 8 flow units, and dashed primary-color guide
  lines show the match (`lib/monitoringHelperLines.ts` pure `snapToGuides`;
  `useMonitoringDiagram.onNodesChange` applies it; `components/monitoring/HelperLinesOverlay.tsx`
  draws through the viewport transform). Toggle "Alignment guides" (on) and "Snap to grid" (off,
  14 px) in the palette. Parented nodes are skipped (their positions are relative).
- **How-to:** five short steps in the palette (add/drag, guides, connect handles, map, delete/save).
- **Custom node:** new `custom` asset type (Box icon). The palette's "Custom node" form takes a name
  and an optional type (e.g. "PLC"); the type replaces "CUSTOM" as the node subtitle and is editable
  in Properties next to the display name. Saved with the layout like every other node.
- **Verification:** `lib/monitoringHelperLines.test.ts` (5 new), `npm test` 33/33, `tsc --noEmit`,
  eslint, `npm run build`. Not checked in a browser (the page is admin-only and no login is
  available in this session); not deployed.
- **Version:** `frontend` 0.1.14→0.1.15, `platform_version` 0.1.42→0.1.43. Image
  `ai-frontend-v2:1.0.16-monitoring-guides` also contains the camera-status fix above.

### 2026-10-07 (frontend-v2 — Monitoring: Select tool and group move) — Completed

- **Request:** "เพิ่ม tool select ให้หน่อยตอนนี้มีแต่ move เราจะย้ายตำแหน่งแบบ group ไม่ได้".
- **Delivered:** a Select / Pan toolbar at the top of the canvas in Edit mode (keys V / H, ignored
  while typing in a field). Select (default): dragging on empty canvas draws a selection box
  (`selectionOnDrag`, nodes must be fully inside — so a large Project Zone is not grabbed by
  accident), Ctrl+click adds nodes, and dragging any selected node moves the whole group; the view
  pans with middle/right drag (React Flow suppresses the context menu for that). Pan: left drag pans,
  as before. A "N selected" badge shows multi-selections; the Properties panel only opens for a single
  item. Alignment guides stay single-node only. Monitor mode is unchanged.
- **Verification:** `npm test` 33/33, `tsc --noEmit`, eslint, `npm run build`. Browser run (Playwright
  + Chromium against `next dev` with a mocked API and a seeded admin session and diagram): box-select
  over two of three nodes → "2 selected", Properties hidden; dragging one moved both by the same
  (140, 84) px while the third stayed at (0, 0); Pan tool drag shifted all nodes equally (-100, -50)
  and selected nothing; V/H switch the tool; a typed "h" in a text field went into the field; a Custom
  node "PLC Line 3" / type "PLC" rendered with its subtitle. No page errors.
- **Not verified:** against the real backend/production data; not deployed.
- **Version:** `frontend` 0.1.15→0.1.16, `platform_version` 0.1.43→0.1.44. Image
  `ai-frontend-v2:1.0.17-monitoring-select` (includes the camera-status and guides work above);
  superseded before deploy by `1.0.18-edge-resources` below.

### 2026-10-07 (frontend-v2 — Monitoring: Edge CPU/GPU/RAM on the node) — Completed

- **Request:** "เอาข้อมูล CPU GPU RAM AND OTHER มาแสดงที่ node edge ด้วยสิ หรือของ server ด้วยก็ดี".
- **Delivered:** a mapped, online Edge node now shows CPU, GPU (when reported), RAM used/total, disk
  usage as bars (green <75 %, amber 75–89 %, red ≥90 %), temperature (amber ≥80 °C, red ≥90 °C) and
  uptime. Source: the heartbeat `resources` block edge-agent `edge_health.go` already sends every
  30 s, already returned by `GET /admin/edges` as `last_heartbeat_meta` (base64 JSON) — no backend
  change. New pure `lib/edgeResources.ts` (+ test), `components/monitoring/nodes/EdgeResourceStats.tsx`.
  An offline Edge shows no numbers (they would be stale); an Edge reporting all zeros shows none.
  Values refresh when the fleet list reloads (page load), not live.
- **GPU gap (edge-agent, not done):** production heartbeats (read-only DB check 2026-10-07) carry no
  `gpu_percent`: edge-agent only reads `/sys/devices/gpu.0/load` and drops the field when 0
  (`omitempty`). Jetson Orin/JetPack 6 exposes the load elsewhere (e.g. under
  `/sys/devices/platform/`). Needs an edge-agent change verified on a Jetson.
- **Server nodes:** not done — no data source exists; diagram "Server" nodes are drawings, and no
  agent reports host stats for the platform servers.
- **Verification:** `lib/edgeResources.test.ts` (5 new, fixture copied from a production heartbeat),
  `npm test` 38/38, `tsc --noEmit`, eslint, `npm run build`. Browser (Playwright, `next dev`, mocked
  `/admin/edges` with base64 meta): online Edge shows "CPU 51% · GPU 82% · RAM 2.4/15.3 GB · Disk
  21% · Temp 80°C · Up 8d 10h"; all-zero Edge and offline Edge show only status; light and dark theme
  screenshots checked; no page errors.
- **Deployed 2026-10-07:** `ai-frontend-v2:1.0.18-edge-resources` on 192.168.100.6 (carries the
  camera-status, guides/Custom node and Select tool entries above too). Checked: container healthy,
  compose tag updated, gateway `/` 200, new code present in the served chunks. Rollback:
  `docker-compose.yml.bak-1.0.14`.
- **Not verified:** a logged-in browser run against production data.
- **Version:** `frontend` 0.1.16→0.1.17, `platform_version` 0.1.44→0.1.45. Image
  `ai-frontend-v2:1.0.18-edge-resources` (includes camera status, guides, Select tool).

### 2026-10-07 (host resource metrics: Edge GPU, live refresh, Server nodes) — Planned

- **Plan:** `docs/plans/host-resource-metrics.md`. Status: Planned. Nothing implemented beyond the
  Edge resource display above.
- **Phase A (edge-agent):** read the Jetson GPU load from the JetPack 6 path, and use `nvidia-smi` on
  x86. Report 0 as 0 (`*float64`). Checked read-only on `edge-8gb-tl5` (L4T R36.4.4): the load is at
  `/sys/devices/platform/gpu.0/load` (976 = 97.6 % at check time). The agent reads
  `/sys/devices/gpu.0/load`, which does not exist there.
- **Phase B (frontend):** refresh `/admin/edges` every 30 s in Monitor mode.
- **Phase C (Server nodes):** needs the user's decision. The recommendation is node-exporter on
  each VM plus an admin-only ai-service proxy with a server-side allowlist. There are three open
  questions in the plan.

### 2026-10-07 (Monitoring: Proxmox host metrics on Server nodes) — Completed

- **Request:** "แล้วพวก cpu ram ของ proxmax ทำยังไงต่อ" → the user created a read-only Proxmox token
  and put it in `~/.env` on 100.5. Details are in `docs/plans/host-resource-metrics.md` (Phase C, as
  built).
- **Delivered:**
  - ai-service `GET /v1/admin/hosts`, admin only, read through `pkg/proxmox` with a pinned TLS
    certificate. It returns the hypervisor and every VM with CPU/RAM/uptime/status, and VM disk
    from the QEMU guest agent. It caches for 15 s.
  - frontend: "Map host (Proxmox)" on Server/other asset nodes, with CPU/RAM/disk/uptime bars.
  - QEMU guest agent installed offline on 8 VMs.
- **Verification:**
  - ai-service: `go build`, `go vet`, and `go test ./...` pass except the two known
    `usecase/quicksetup` dry-run tests (pre-existing; the local sandbox Python cannot start).
  - The new tests: client (pin accepted/rejected, an unpinned self-signed certificate rejected, no
    token in errors, node name path-escaped), repository (production-shaped data; templates and
    containers skipped; VM image size never used as disk; root filesystem preferred), usecase
    (not-configured; one guest-agent failure does not fail the list; stopped VMs are not queried;
    TTL cache; errors not cached) and handler (unauthenticated 401, member 403, admin 200, 503,
    502, no upstream detail leaked).
  - Three invariants were broken on purpose (pin check, VM disk source, admin check). Each made its
    test fail.
  - **Real Proxmox:** a temporary probe binary, built from the same client, repository and
    usecase, ran on 100.5 with the real token. It listed jm-server and 9 VMs with real CPU/RAM. Disk
    came from the guest agent for 8 VMs (jm-lot: n/a, no agent). A wrong pin was rejected by the
    real server. The probe was removed from the repo and the host.
  - frontend: `npm test` 43/43, `tsc`, eslint and `npm run build` pass. Playwright with a mocked
    `/admin/hosts`: a mapped VM node shows "CPU 0.3% · RAM 3.2/8.0 GB · Disk 13% · Up 46d 21h";
    mapping through the select works; with 503 the panel says "not configured" and the nodes show
    "no metrics".
- **Deployed 2026-10-07:** `ai-service:1.10.28-host-metrics` and `ai-frontend-v2:1.0.19-host-metrics`
  (`PROXMOX_TLS_FINGERPRINT` added to `~/.env`). Checked: health, `PROXMOX_*` present in the
  container, no "host metrics disabled" log, route registered, 401 unauthenticated via the gateway.
- **Version:** `ai_service` 0.1.14→0.1.15, `frontend` 0.1.17→0.1.18, `platform_version`
  0.1.45→0.1.46.

### 2026-10-07 (host metrics: real RAM via node-exporter, bare-metal workers) — Completed

- **Why:** the user asked why the "AI server" RAM showed full. On jm-core-01 (100.5) `free` showed
  1.1 GB used, 14 GB buff/cache and 14 GB available. Nothing was wrong: Proxmox's VM `mem` counts
  the guest page cache (mostly MinIO's files). The user chose node-exporter on every host, with
  basic auth.
- **Exporter install (offline):** `prometheus-node-exporter` 1.7.0-1ubuntu0.3 (24.04) / 1.10.2-1
  (26.04). The packages were verified against each target's apt index SHA-256. Basic auth uses
  user `tianyan` and a random password generated on 100.5 into `~/.env` (`NODE_EXPORTER_USER`,
  `NODE_EXPORTER_PASSWORD`; never printed; backup `~/.env.bak-before-node-exporter`). The hosts
  hold only the bcrypt hash in `/etc/prometheus/node-exporter-web.yml`. The install script masks
  the service during `dpkg -i`, so it is never up without auth. The first run failed on 26.04
  because the package does not create `/etc/prometheus`; the script now does.
  - **Done:** 100.13. Checked from 100.5: no auth 401, wrong password 401, correct password returns
    metrics (MemAvailable 7.08/7.76 GB, against Proxmox's 5.6 GB "used").
  - **Done on all 10 hosts** (100.4/.5/.6/.7/.9/.11/.13/.24 and bare-metal 100.25/.26): active,
    unauthenticated 401. ufw was enabled on 100.4/.6/.7/.9/.11/.24, so each got
    `ufw allow from 192.168.100.5 to any port 9100 proto tcp`. 100.13 → 100.4:9100 is still
    blocked (checked).
  - **Follow-up (same day):** the UI still showed 15/16 GB for 100.5. Cause: the ai-service
    container (docker network `jmadmin_default`, 172.18.0.0/16, bridge `br-9e05f0bc284d`) scraping
    its own host's exporter is filtered by ufw on 100.5. Fix:
    `ufw allow in on br-9e05f0bc284d from 172.18.0.0/16 to any port 9100 proto tcp`. Checked: the
    container now reads 0.9/15.6 GB from 192.168.100.5:9100, and 100.13 → 100.5:9100 is still
    blocked. If that docker network is ever recreated, the bridge name changes and the rule must
    follow.
- **ai-service:**
  - `pkg/nodeexporter` is a basic-auth scraper with a minimal text-format parser, plus
    `repository.HostExporterRepository`.
  - Proxmox `GuestIPv4s` comes from the guest agent `network-get-interfaces`.
  - The usecase picks each VM's first IPv4 inside `NODE_EXPORTER_ALLOWED_CIDR` (default
    192.168.100.0/24; loopback and docker bridges excluded) and scrapes `:9100`.
  - **Memory:** total − MemAvailable, with `mem_excludes_cache: true`. When the exporter is
    missing or down, Proxmox's figure stays, marked as including cache.
  - **Disk:** the guest agent first, else the exporter's `/` filesystem.
  - **Bare-metal:** servers come from `NODE_EXPORTER_HOSTS` ("name=ip,..."; entries outside the
    CIDR are skipped and logged), with kind `server`. CPU % is taken from two samples 1 s apart;
    an unreachable server shows offline.
  - Every scrape target is bounded by the server-side CIDR, so a guest cannot steer the server to
    another address.
- **frontend:** a "RAM*" label plus tooltip when a VM's RAM is still Proxmox's figure. Bare-metal
  servers appear in "Map host" as `name (server)` (`hostKey` `server:<name>`).
- **Verification:**
  - Go: `go build`, `go vet`, and `go test ./...` pass except the two known `usecase/quicksetup`
    failures. New tests: the parser (on a real response shape), basic auth and 401, memory from
    MemAvailable, guest addresses outside the allowlist (loopback, 10/8, link-local, docker,
    IPv6) never scraped, Proxmox memory kept when the exporter is down, bare-metal CPU 25 % from
    two samples, unreachable or outside-CIDR servers offline, and env parsing (defaults, bad
    entries skipped and logged without the password, invalid CIDR/port disable).
  - Removing the allowlist check made three tests fail.
  - frontend: 44/44, `tsc`, eslint and build pass.
- **Deployed 2026-10-07:** `ai-service:1.10.29-node-exporter` (`NODE_EXPORTER_HOSTS` added to
  `~/.env`) and `ai-frontend-v2:1.0.20-node-exporter`. Checked:
  - health, and env keys present in the container;
  - the container reaches the exporters;
  - from 100.5, an authenticated read of all 10 exporters gives used RAM excluding cache
    (100.5: 0.9/15.6 GB, where Proxmox said 15.3; VMs 0.6–1.6 GB; workers 10.7/62.2 and 11.2/60.9 GB).
- **Not verified:** the admin-logged-in page against production (no admin login in this session).
- **Still open:** GPU on the bare-metal workers (needs an `nvidia-smi` textfile collector); 100.14
  (`jm-lot`): guest agent + exporter, waiting on its host key.
- **Version:** `ai_service` 0.1.15→0.1.16, `frontend` 0.1.18→0.1.19, `platform_version`
  0.1.46→0.1.47.

### 2026-10-07 (ai-worker ↔ ai-service job lifecycle: leases, idempotent pull/complete) — Completed

- **Request:** "เช็ค code worker ปัจจุบันหน่อย" → review → "จัดการเลย".
- **Found (confirmed on production data, read-only):**
  1. No reclaim of dead jobs. Production held 4 stuck jobs: `train_detect` running since
     2026-07-24, and 3 jobs stuck in `cancelling` since July/September.
  2. The worker retries `POST /jobs/pull` on a timeout or 5xx. A lost response stranded the
     jobs it had claimed.
  3. `/complete` was not idempotent. A retry created a second ModelVersion, version numbers came
     from `len(list)+1`, and there was no unique index. A late failure could flip a completed job
     to failed.
  4. `UpdateJobStatus` set `status='running'` on every progress report, which undid a user's
     cancel (and could reopen finished jobs).
  5. `CreateModelVersion` never inserted `onnx_key`: of 41 trained versions only 1 had one, so the
     exported ONNX was uploaded but never recorded.
  6. The worker reported success on partial work: on shutdown, handlers `break` and return; failed
     annotation saves were counted as annotated; training continued when images failed to
     download.
  7. The advertised job types were wrong: `export_onnx` was advertised with no handler, and
     `augment_detect` was not advertised.
  - Correction to the review: an ONNX export failure is **not** fatal for Jetson. DeepStream
    downloads `.pt` and builds its engine on the device; only mobile Edges need ONNX. So it is
    recorded in the result instead of failing the job.
- **ai-service:**
  - Migration `036_job_leases.sql`:
    - New columns: `lease_expires_at`, `attempts`, `claim_request_id`.
    - Closes jobs that were stuck before leases existed: no progress for more than 1 h →
      `failed`, `cancelling` → `cancelled`. They are never requeued, so weeks-old training does
      not restart. Live in-flight jobs get a 10-minute lease with attempts=3.
    - Unique indexes `model_versions(job_id)` and `(project_id, version_num)`.
  - Claim sets a lease (`JOB_LEASE_SECONDS`, default 180 s). The heartbeat `runningJobIds`
    renews only the jobs the worker reports; when the field is absent (older worker) everything
    it holds is renewed.
  - Pull `requestId` replays an earlier claim.
  - The sweeper runs every 30 s. Expired leases are requeued up to 3 attempts only for re-runnable
    types (train_detect, train_verify, infer_test, predict_video, predict without saving
    annotations); other jobs are closed with an explanation (auto-label and augment write into the
    dataset as they run).
  - Progress never changes status. Complete/fail only move held jobs; a repeat returns
    `{"ok":"1","duplicate":"1"}`.
  - `CompleteJobWithVersion` is one transaction (per-project lock, `MAX+1`).
  - A `cancelling` job that fails ends as `cancelled`.
  - The `onnx_key` insert is fixed, and the leftover `completeJob DEBUG` log is removed.
- **ai-worker:**
  - The heartbeat sends `runningJobIds`; the pull sends `requestId`.
  - Advertised job types are restricted to types with a handler (training adds `augment_detect`;
    export advertises none).
  - Worker shutdown releases the job (no report → lease expiry → requeue) instead of failing it
    or reporting a partial run as success.
  - predict fails the job if any annotation batch failed to save.
  - Training refuses to run when more than 5 % of images fail to download.
  - The train result records `weights` (best/last) and `onnx_exported` / `onnx_error`.
- **Verification:**
  - **Real Postgres 16:** migrated to 035 with the real `cmd/migrate`, seeded jobs shaped like the
    stuck production ones, then 036 applied. Result: July running → failed, July cancelling →
    cancelled, recent running → lease with attempts=3, completed untouched; indexes created.
  - New DB-backed tests (run only with `AI_SERVICE_TEST_DATABASE_URL`, otherwise skipped):
    - repository: claim replay, renewing only reported jobs, sweep primitives, progress keeping
      `cancelling`, one-shot terminal transitions, idempotent version creation with numbering and
      `onnx_key`;
    - HTTP: real worker routes, use case and SQL through lost pull → dropped job → expiry →
      requeue → re-claim and renewal → complete → retried complete (duplicate) → a late failure
      and late progress ignored.
  - Breaking replay, progress status, the `onnx_key` insert, or the completion guard each failed
    its test. Without the status guard, the new unique index still stopped the duplicate version
    (500, not a second row).
  - Usecase sweep-policy tests. `go test ./...` passes except the two known `usecase/quicksetup`
    failures (local sandbox Python).
  - Worker: `pytest` 27/27 (9 new). Breaking shutdown release, `requestId` or the download
    threshold each failed a test.
- **Not verified:** a GPU training run with the new worker. The new worker image is code-only on
  top of the deployed `1.10.17-yolo26n-bundled` (same torch/CUDA/model layers), because the pinned
  Ultralytics base cannot be pulled from this machine.
- **Version:** `ai_service` 0.1.16→0.1.17, `ai_worker` 1.10.17-yolo26n-bundled→1.10.18-job-leases,
  `platform_version` 0.1.47→0.1.48. Images: `ai-service:1.10.30-job-leases`,
  `ai-worker:1.10.18-job-leases` (built on 100.25). Superseded before deploy by the
  `1.10.31-gpu-metrics` / `1.10.19-gpu-metrics` images below, which carry this work too.

### 2026-10-07 (Worker Monitor: live GPU load, VRAM, temperature, power) — Completed

- **Request:** "worker เพิ่ม gpu ความร้อน และค่าที่ใช้ใน monitor ด้วย".
- **ai-worker:** new `worker/gpu_metrics.py`. Each heartbeat (every 30 s) runs
  `nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,power.limit,fan.speed`
  with a 3 s timeout, and sends `deviceInfo.gpus`. `[N/A]` readings are sent as null, and a missing
  or failing `nvidia-smi` gives `[]` without breaking the heartbeat.
- **ai-service:** `DeviceInfo.gpus []GPUReading`, kept in memory as before (at most 16 GPUs per
  worker) and served by `GET /v1/system/device-info`.
- **frontend-v2:** Worker Monitor has a GPU column per worker. Each GPU shows its name,
  temperature (amber at 80 °C or more, red at 88 °C or more), load and VRAM bars, power/limit and
  fan. An offline worker's last reading is shown dimmed. New: `lib/workerGpu.ts` (+ test, validates
  the untrusted list), `components/workers/GpuStats.tsx`; `useWorkerMonitor` also fetches
  device-info, and a failure there does not hide the worker list.
- **Verification:**
  - The real collector ran inside the production worker container on 100.25 and returned:
    RTX 5090, 0 % load, 1026/32607 MB, 34 °C, 4.45/575 W, fan 0 %.
  - Unit tests: worker `pytest` 30/30 (3 new: the real line, `[N/A]`, malformed lines, missing or
    timed-out tool). ai-service handler test: heartbeat → device-info round trip, 16-GPU cap,
    null sensor kept null. frontend `npm test` 47/47, plus `tsc`, eslint and build.
  - Playwright with a mocked API, light and dark theme: a busy worker shows "RTX 5090 82°C · Load
    87% · VRAM 23.5/31.8 GB · Power 512/575 W · Fan 64%"; an offline worker shows its last reading
    dimmed.
- **Not verified:** readings during a real GPU training run; not deployed.
- **Version:** `ai_service` 0.1.17→0.1.18, `ai_worker` →1.10.19-gpu-metrics, `frontend`
  0.1.19→0.1.20, `platform_version` 0.1.48→0.1.49. Images `ai-service:1.10.31-gpu-metrics`
  (includes job leases + migration 036), `ai-frontend-v2:1.0.21-worker-gpu`,
  `ai-worker:1.10.19-gpu-metrics` (code-only build on 100.25, includes the job-lease worker changes).

### 2026-10-07 (deploy: migrate refused on line-ending checksums) — Completed

- **What happened:** the worker (`1.10.19-gpu-metrics`) and frontend (`1.0.21-worker-gpu`) were
  deployed. The ai-service step stopped at `./migrate`, so the service stayed on
  `1.10.29-node-exporter` and 036 was not applied. The runner refused before touching the
  database: 9 ledger checksums (021–027, 034, 035) did not match. The image was built from a
  Windows checkout (`core.autocrlf=true` → CRLF), and the production ledger holds a mix of
  CRLF-recorded and LF-recorded files.
- **Fix:** `internal/migrations/runner.go` accepts a recorded checksum that matches the file with
  only its line endings changed (LF or CRLF variant). Any content edit is still refused. New
  migrations are recorded with their raw checksum as before. Test: line-ending-only differences
  accepted, a content edit rejected.
- **Checked against production (read-only):** with the new rule all 37 ledger rows match the
  repository files; only `036_job_leases.sql` is pending.
- **Compatibility meanwhile:** the new worker against the old ai-service is safe (the extra fields
  `requestId` / `runningJobIds` / `deviceInfo.gpus` are ignored). The GPU column stays empty until
  ai-service is updated.
- **Version:** `ai_service` 0.1.18→0.1.19, `platform_version` 0.1.49→0.1.50. Image
  `ai-service:1.10.32-migrate-fix` (job leases + migration 036 + GPU readings + this fix).
- **Deployed 2026-10-07:**
  - Services: `ai-service:1.10.32-migrate-fix` (100.5), `ai-worker:1.10.19-gpu-metrics` (100.25,
    built code-only on the host), `ai-frontend-v2:1.0.21-worker-gpu` (100.6).
  - Migration: `036_job_leases.sql` was recorded at 12:23:18. The 4 stuck jobs are closed: the
    July `train_detect` → failed; the two July `predict` jobs and the September `train_detect`
    (cancelling) → cancelled. No job is queued, running or cancelling. Both unique indexes exist.
  - Live checks: ai-service is healthy and logs no errors; the worker re-registered
    (`gpu-worker-01`) and its pulls and heartbeats return 200 against the new service.
- **Not verified:** the GPU column and lease renewal during a real training run, logged in as admin
  (no admin login in this session).

### 2026-10-07 (frontend-v2 — Monitoring: copy, paste, duplicate the selection) — Completed (deploy pending)

- **Request:** "กลับมาที่ /monitoring หน่อยเราอยากได้ copy ตอน select อะ".
- **Delivered (Edit mode):**
  - Ctrl/Cmd+C copies the selected nodes plus the links whose both ends are selected.
  - Ctrl/Cmd+V pastes them with new ids (keeping the `asset:`/`zone:` prefix). Links are rewired to
    the copies, each paste lands 40 units further than the last, and the pasted set is selected so
    it can be dragged right away.
  - Ctrl/Cmd+D duplicates without replacing the clipboard.
  - Copy, Paste and Duplicate buttons sit next to Select/Pan.
  - Shortcuts are ignored while typing in a field, and Ctrl+C is left to the browser when no node
    is selected.
  - Copies keep their mapping (`hostKey`, `resourceId`). Remap them in Properties if a copy stands
    for a different machine.
  - New pure `lib/monitoringClipboard.ts` (+ test, including that the clipboard is a deep copy).
- **Verification:**
  - `npm test` 50/50, `tsc`, eslint, `npm run build`.
  - Playwright (mocked API, seeded diagram A–B linked plus a separate C): box-select A+B, then
    Ctrl+C enables Paste; Ctrl+V → 5 nodes / 2 links with "2 selected"; a second Ctrl+V → 7 / 3,
    the copies at x 583 / 624 / 664; Ctrl+D → 9 / 4 with the duplicate selected; no page errors.
- **Version:** `frontend` 0.1.20→0.1.21, `platform_version` 0.1.50→0.1.51. Image
  `ai-frontend-v2:1.0.22-monitor-copy`. Superseded before deploy by `1.0.23-monitor-zones` below.

### 2026-10-07 (frontend-v2 — Monitoring: zones carry their nodes; edit-mode grid) — Completed (deployed as `1.0.23-monitor-zones`; zone bug fixed below)

- **Request:** "ถ้าเรา move project zone, node ที่อยู่ใน zone จะต้องตามไปด้วย และเอา grid เข้ามาใน mode
  edit ด้วย ไกด์จะได้ทำงานได้ดีขึ้น".
- **Zones carry their contents:** while a Project Zone is dragged (alone or in a multi-selection),
  every node whose center is inside it moves by the same delta. A nested zone moves only when it is
  wholly inside. Nodes already in the same drag do not move twice. Membership is measured at drag
  time, so dragging a node out of the zone detaches it; there is no parent link to maintain. A
  zone's own members are excluded as alignment-guide targets while it moves. New pure
  `lib/monitoringZones.ts` (`rectOf` moved there, `zoneMembers`, `zoneFollowerChanges`) + test.
- **Edit-mode grid:** dots every 14 units (the snap grid) and major lines every 70 units. "Snap to
  grid" is now on by default. Monitor mode keeps its plain background.
- **Verification:**
  - `npm test` 53/53 (3 new), `tsc`, eslint, `npm run build`.
  - Playwright (mocked API, seeded zone with one node inside and one outside): dragging the zone
    moved the inside node by exactly the zone's delta (134, 80) and the outside node by (0, 0).
    After the inside node was dragged out of the zone, moving the zone moved it by (0, 0).
  - Edit mode renders the two grid patterns and Monitor mode one plain background; screenshot
    checked; no page errors.
- **Version:** `frontend` 0.1.21→0.1.22, `platform_version` 0.1.51→0.1.52. Image
  `ai-frontend-v2:1.0.23-monitor-zones` (includes the copy/paste work above).

### 2026-10-07 (frontend-v2 — Monitoring: zone picked up nodes it was dragged across; undo/redo) — Completed (zone-carry part superseded below; undo/redo kept)

- **Report:** "Zone มันแปลกๆลากผ่าน node ไหน node นั้นติดเข้ามาด้วย Control + Z กลับก็ไม่ได้".
- **Cause:** `1.0.23` re-measured the zone's members on every drag step, so any node the zone passed
  over became a member and was carried along. The page also had no undo.
- **Fix:**
  - A drag session freezes each dragged zone's members at the first step and keeps them until the
    drag ends. `zoneFollowerChanges` takes a `membersOf` callback, and a regression test shows that
    re-measuring would grab the passed-over node.
  - Undo/redo reuses the generic `lib/workflowEditor/editHistory.ts` with whole-drawing snapshots,
    up to 100 steps.
    - Covered: drag (one step per drag), resize, add node/zone, delete (a node and the links it
      removes are one step), link, reverse link, paste/duplicate, clear, and property edits (typing
      in one field within 1 s is one step).
    - Shortcuts: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y, plus Undo/Redo buttons on the toolbar.
      They are ignored while typing in a field.
    - Restoring clears the selection, and the history resets when the saved layout loads.
- **Verification:**
  - `npm test` 54/54, `tsc`, eslint, `npm run build`.
  - Playwright (mocked API): a zone dragged ~520 px across another node moved (499, 43) with its
    member and left the crossed node at (0, 0).
  - Ctrl+Z restored the exact start positions; Ctrl+Shift+Z restored the exact dragged positions.
  - Deleting a linked node went (4, 1) → (3, 0) nodes/links, and Ctrl+Z returned (4, 1).
  - Adding a Server went (4, 1) → (5, 1), and Ctrl+Z returned (4, 1) with Undo disabled at the
    start of history. No page errors.
- **Version:** `frontend` 0.1.22→0.1.23, `platform_version` 0.1.52→0.1.53. Image
  `ai-frontend-v2:1.0.24-monitor-undo`.

### 2026-10-08 (frontend-v2 — Monitoring: zones no longer carry nodes; zones always behind) — Completed (deploy pending)

- **Request:** "ลาก zone แล้ว node ที่เป็น children มาด้วยเราว่าเอาออกเลย แล้วปรับให้มันอยู่ข้างหลังตลอดก็พอ".
- **Decision (supersedes the 2026-10-07 "zones carry their nodes" entry):** a Project Zone moves on its
  own. The member/follower logic and its tests were removed. `lib/monitoringZones.ts` now keeps
  only `rectOf` plus a new `layerOf`.
- **Zones always behind:** display `zIndex` comes from `layerOf`: zones are always -10, other nodes
  at least 10, whatever was saved. React Flow's `elevateNodesOnSelect` is off, so a selected or
  dragged zone no longer rises over the nodes drawn on it. Undo/redo, grid, guides and copy/paste
  are unchanged.
- **Verification:**
  - `npm test` 52/52 (zone-follow tests removed; 2 new for `layerOf`/`rectOf`), `tsc`, eslint,
    `npm run build`.
  - Playwright (mocked API, zone saved with zIndex 50 as legacy data):
    - computed z-index is -10 for the zone and 10 for the node, at load and while the zone is
      selected;
    - dragging the zone moved it (189, 47) and the node (0, 0);
    - clicking the node lying over the zone selects the node, not the zone;
    - Ctrl+Z put the zone back. No page errors.
- **Version:** `frontend` 0.1.23→0.1.24, `platform_version` 0.1.53→0.1.54. Image
  `ai-frontend-v2:1.0.25-zones-behind` (supersedes the undeployed `1.0.24-monitor-undo`; carries its
  undo/redo).

### 2026-10-08 (frontend-v2 — Monitoring: summary card; GPU Worker and Agent nodes) — Completed (deploy pending)

- **Request:** "เพิ่ม card sticker summary node แต่ละ type หน่อย แล้วก็เพิ่ม node worker and agent ให้หน่อย".
- **Summary card:** a floating card at the top-left of the canvas, placed below the edit toolbar in
  Edit mode. It counts the diagram's nodes per type in palette order, including Project Zones, with
  a total. For nodes showing a live status it adds green/amber/red counts (online / degraded /
  offline). Pure `lib/monitoringSummary.ts` `summarizeDiagram`, which uses a new shared
  `statusTone` (`statusColor` now derives from it; idle/busy count as healthy).
  `components/monitoring/DiagramSummary.tsx`.
- **GPU Worker node** (Gpu icon):
  - "Map GPU worker" lists the registered workers.
  - The node shows the worker's key, its idle/busy status (offline after 90 s without a
    heartbeat), and GPU load, VRAM and temperature from the worker heartbeat (first GPU).
  - Worker data is loaded with the fleet; a failure there does not hide the page.
  - New `lib/workersApi.ts` (`listWorkers`, `listWorkerDevices`, `isWorkerConnected`) is now also
    used by the Worker Monitor hook instead of its inline fetches.
  - The node stats gained a VRAM bar.
- **Agent node** (Bot icon): mapped like a Server through "Map host (Proxmox)" (e.g. VM 107
  `jm-agent`).
- **Verification:**
  - `npm test` 55/55 (3 new), `tsc`, eslint, `npm run build`.
  - Playwright (mocked edges, hosts, workers, device-info):
    - the summary reads "5 nodes · Project Zone 1 · Server 1 · Edge 1 (1 up) · GPU Worker 1
      (1 up) · Agent 1 (1 up)";
    - the worker node reads "gpu-worker-01 · busy · GPU 87% · VRAM 23.5/31.8 GB · Temp 82°C";
    - the Agent mapped to `vm:107` reads "online · CPU 3.2% · RAM 0.6/7.2 GB · Disk 25% · Up 1d 2h";
    - the Map GPU worker select lists the worker, and the Worker Monitor page still renders after
      the refactor.
  - The card first overlapped the toolbar on a narrow canvas; it was moved and the screenshot
    rechecked. No page errors.
- **Version:** `frontend` 0.1.24→0.1.25, `platform_version` 0.1.54→0.1.55. Image
  `ai-frontend-v2:1.0.26-monitor-summary` (includes `1.0.25-zones-behind` if that was not deployed).

### 2026-10-08 (frontend-v2 — Monitoring: link from any side of a node) — Completed (deploy pending)

- **Request:** "ตอนนี้ node มันเชื่อมต่อเส้นได้แค่บนล่าง ทำซ้ายขวาเพิ่มด้วยสิ".
- **Delivered:**
  - Asset nodes get left and right handles (ids `left` / `right`) next to the existing top and
    bottom ones. Top and bottom keep no id, so links saved before this still attach where they did.
  - The canvas uses `ConnectionMode.Loose`, so a link can start or end on any handle.
  - Handle ids are saved on the link, survive copy/paste, and undo/redo covers new links.
  - The palette how-to was updated.
- **Verification:** `npm test` 55/55, `tsc`, eslint, `npm run build`. Playwright with a seeded diagram
  and a legacy link without handle ids:
  - each node has 4 handles, and the legacy link renders;
  - A.right → B.left and A.left → C.top create links (1 → 2 → 3);
  - the saved layout records `[a, right, b, left]` and `[a, left, c, null]`, with the legacy link
    unchanged;
  - Ctrl+Z removed the last link; the screenshot shows a horizontal side-to-side link. No page
    errors.
- **Version:** `frontend` 0.1.25→0.1.26, `platform_version` 0.1.55→0.1.56. Image
  `ai-frontend-v2:1.0.27-side-handles` (includes the summary card, Worker/Agent nodes and
  zones-behind work above).

### 2026-10-08 (deploy: Edge installers set the *.dxfa.srt hosts entries) — Completed

- **Trigger:** the new Jetson Edge 192.168.81.230 (edge-agent 1.9.35, image_measure_v1 runtime, no
  MVS) installed fine but never heartbeated:
  `lookup ai.dxfa.srt on 127.0.0.53:53: i/o timeout`. It had the platform Root CA, from the Jetson
  installer bundle, but no `/etc/hosts` entries and no DNS on eth0. edge-8gb-tl5 works because its
  hosts entries were added by hand. Its local UI (:9090) user is `edge`. The password is random
  per device from the installer, kept in `/etc/edge-agent/edge-agent.env`, root-only.
- **Fix:**
  - **`deploy/cert/dxfa-hosts.sh`**, one shared list: ai and backend → 192.168.100.9, git →
    100.7, registry → 100.24.
    - A name that already resolves to the right address is left alone.
    - A wrong live mapping is replaced; commented lines are kept.
    - It is idempotent. `DXFA_HOSTS_FILE` overrides the hosts file for tests.
  - **`cert/install-cert-linux.sh`** sources it, which adds `backend.dxfa.srt` (it was missing).
    It also falls back to `python3` for the health check, because Jetson has no curl.
  - **`install-jetson-edge.ps1`** bundles the helper (so it is in SHA256SUMS), and
    `install-jetson-edge-remote.sh` applies it right after the CA step; an older bundle without it
    only warns.
  - **`install-cert.ps1`** uploads the helper and strips CR from both scripts before running them.
    A Windows checkout (`core.autocrlf`) gives them CRLF endings, which bash rejects. That made
    `install-cert.ps1` unusable from this PC.
- **Verification:**
  - `bash -n` on all three scripts.
  - ubuntu:24.04 container, against a test hosts file: wrong `ai` mapping replaced, correct `git`
    kept, `backend`/`registry` added, a commented `ai` line kept, a second run changes nothing.
  - A CRLF copy fails `bash -n`; after the installers' `sed` it parses.
  - Full `install-cert-linux.sh edge` run from CRLF copies in /tmp, with stubbed
    `update-ca-certificates`/`systemctl`/`curl`: it installs the CA, restarts edge-agent, verifies
    and exits 0. The container already resolved all four names via this PC's resolver, so the
    "leave alone" branch ran.
  - Not run on a real Jetson (sudo needs the device password).
- **For 192.168.81.230 now:** `deploy\install-cert.ps1 -TargetIp 192.168.81.230 -Type edge -Username edge`.
  This also restarts edge-agent.

### 2026-10-08 (frontend-v2 — Monitoring: stutter with many nodes) — Completed (deploy pending)

- **Report:** "หน้า /monitoring พอ node เยอะ มันกะตุก".
- **Measured** (Playwright/Chromium, `next dev`, 200 nodes / 199 links): Edit mode idle **35 fps**
  (worst frame 50 ms); while dragging 36 fps, and only 43 mouse moves processed in 3 s (about
  70 ms each).
- **Causes:**
  1. Every link ran its default "flow" animation: 3 SMIL `<animateMotion>` packets per link, each
     with a CSS `drop-shadow` filter, so 597 filtered elements repainted every frame.
  2. `displayNodes` rebuilt every node object on every render, so React Flow re-rendered all nodes
     on every drag step.
- **Fix:**
  - New pure `lib/monitoringDisplay.ts`: `deriveDisplayNode` (moved out of the page) and
    `deriveDisplayNodes`, which caches per node in a `WeakMap` keyed by the node object plus a
    memoized `DisplayContext`. An unchanged node returns the same object, so a drag re-renders
    only the dragged node.
  - `AssetNode`, `ZoneNode` and `PipelineEdge` are `memo`. The summary is memoized.
  - `onlyRenderVisibleElements` is on.
  - Link packets render only in Monitor mode (read through `MonitorModeContext`, so a mode switch
    does not rewrite every link object), and the per-packet `drop-shadow` is gone.
  - Found while re-testing: the Summary card (added 2026-10-08) sat over nodes at the canvas
    top-left and swallowed clicks and drags there (a zone header under it could not be dragged).
    It is now `pointer-events: none`.
- **Verification:**
  - `npm test` 58/58 (3 new: unchanged nodes keep identity, a context change rebuilds, zones
    stacked behind without mutating saved data), `tsc`, eslint, `npm run build`.
  - Same benchmark after the fix:
    - 200 nodes: idle **60 fps** (17 ms), dragging **60 fps** with 180 moves in 3 s (4× the
      throughput); Monitor mode with 597 packets 60 fps.
    - 500 nodes / 499 links: Edit idle and dragging 60 fps; Monitor with 1,497 packets 59 fps.
  - Regression scripts (copy/paste, zone drag/stacking/undo, side handles, summary + worker/agent
    nodes) pass.
  - The 2026-10-07 "zone carries nodes" undo script is obsolete since that behavior was removed
    (and with visible-only rendering it cannot locate a node that auto-pan moved off screen).
- **Not verified:** a production build on a real admin session with the live diagram.
- **Version:** `frontend` 0.1.26→0.1.27, `platform_version` 0.1.56→0.1.57. Image
  `ai-frontend-v2:1.0.28-monitor-perf` (includes side handles and everything since `1.0.26` that is
  not deployed yet).

### 2026-10-08 (deploy: VNC + GDM auto-login on Jetson Edges) — Completed (verified on 81.230)

- **Request:** "81.230 ไม่ได้ลง vnc หรอ" → "ลงแบบ tl5 พร้อมเปิด auto-login และเพิ่มใน script install edge agent".
- **Findings (read-only):**
  - There was no VNC in any installer or doc. edge-8gb-tl5 had it set up by hand on 2026-09-23:
    x11vnc 0.9.16 as `x11vnc.service` sharing the desktop on :5901 (currently inactive).
  - 81.230 had no VNC. GDM sat at the greeter with no auto-login and no Ubuntu universe apt index;
    it lacked only `x11vnc`, `tk` and `tk8.6`.
- **Packages:** `x11vnc_0.9.16-8`, `tk_8.6.11+1build2`, `tk8.6_8.6.12-1build1` (jammy, arm64) from
  ports.ubuntu.com, in `artifacts/jetson-vnc-debs/` (git-ignored). Integrity chain:
  - jammy `InRelease` passes `gpgv` with the Jetson's own `ubuntu-archive-keyring.gpg` ("Good
    signature", 2018 key);
  - the main/universe `Packages.xz` SHA-256 match InRelease;
  - each `.deb` SHA-256 matches its index.
- **`deploy/jetson-vnc/install-vnc.sh <deb-dir> [user]`** (offline, idempotent):
  - installs the 3 debs unless x11vnc is present;
  - sets `AutomaticLoginEnable=True` / `AutomaticLogin=<user>` under `[daemon]` in
    `/etc/gdm3/custom.conf`, replacing commented or old keys, with a one-time `.bak-vnc` backup;
  - generates an 8-character VNC password only if `~/.vnc/x11vnc.pass` is missing. The password is
    printed once and kept in `/var/lib/edge-agent/initial-vnc-password` (root, 0600).
  - `x11vnc.service` runs as the user with `-display WAIT:cmd=FINDDISPLAY -auth guess`, so it needs
    no display number or uid and waits for the auto-login session. Other options are as on tl5:
    `-rfbport 5901 -forever -shared -noxdamage -repeat`.
- **Installer:** `install-jetson-edge.ps1` bundles `vnc/` (debs + script) by default, or not with
  `-SkipVnc`. `install-jetson-edge-remote.sh` runs it for `${SUDO_USER:-edge}` after the hosts
  step, and only warns when `vnc/` is absent.
- **Verification so far:**
  - `bash -n` passes and both `.ps1` files parse.
  - ubuntu:24.04 container with stubbed dpkg/x11vnc/systemctl and 81.230's real `custom.conf`:
    auto-login was written once under `[daemon]` with the commented keys replaced; a second run
    kept the password and added no duplicate lines; permissions are `.vnc` 700, pass 600, root copy
    600; the unit is correct.
  - The bundle is staged in `/tmp/edge-vnc` on 81.230 with the debs' SHA-256 re-checked there.
- **81.230 (Edge-curing-unit3), after the user ran the script and rebooted:**
  - x11vnc 0.9.16-8, tk and tk8.6 are installed; `x11vnc.service` is active and enabled.
  - It listens on `0.0.0.0:5901` and `[::]:5901`. The journal shows "The VNC desktop is: edge:1",
    so FINDDISPLAY found the auto-login session (`edge` on seat0/tty2).
  - From the PC, TCP 5901 is reachable and the banner is `RFB 003.008`.
  - edge-agent is still active. Its route to 100.9 is via eth0, `ai.dxfa.srt` resolves to
    192.168.100.9, and the heartbeat is current (agent 1.9.35).
- **Headless desktop size (follow-up "ทำให้มันเป็น 1920*1080"):**
  - With no monitor, the Tegra X server starts at 640×480.
  - **Tried and failed:** `xrandr --fb 1920x1080` enlarges the X screen and x11vnc follows, but
    GNOME Shell keeps its 640×480 monitor. A screenshot showed the desktop in the top-left corner
    of a black 1920×1080 frame. Reverted live to 640×480; the xrandr autostart was removed from
    `install-vnc.sh` (it deletes the two files if an earlier run left them).
  - **Root cause of the black VNC screen (found later):** with no monitor, GNOME Shell (mutter 42.9)
    has zero logical monitors (`meta_display_get_monitor_geometry: assertion 'monitor >= 0 && monitor < n_logical_monitors' failed`),
    so it draws no panel or wallpaper. x11vnc is fine: a capture through a plain x11vnc shows only the
    cursor, while client windows (e.g. Software Updater) are in the X root.
  - **Still open:** the desktop needs a monitor that X thinks is connected: an HDMI dummy plug, or
    `ConnectedMonitor`/`Virtual` in `/etc/X11/xorg.conf` (sudo + gdm restart, untested). Not applied.
    tl5 has the stock `xorg.conf` and currently sits at the GDM greeter (no auto-login session).
- **Camera link on 81.230 (follow-up "กล้อง connect ไม่ได้"):**
  - Not an encode/decode problem. All 8 cameras (192.168.1.101–108, eth1) answer RTSP `401 Digest`.
    The agent's `connected`/`no_signal` is only a 3 s TCP dial (`camera.go`), and no deployment is
    running on this Edge, so no stream was being decoded.
  - **Finding:** every ~10 s the whole camera LAN stops answering for 1–5 s, in all cameras at once
    (30 TCP probes per camera: 22–26 ok). eth0 (office LAN) lost nothing in the same minute.
    eth1 is 1000 Mb/s full duplex, 1 link-up and 0 flaps since boot, and 0 NIC errors, so the Jetson
    and its port look fine and the loss is on the cable/switch/cameras side. cam04's `no_signal`
    at 12:09 was one such window; it reads `connected` again.
  - **NVR:** the user confirmed the cameras are connected through an NVR. `192.168.1.200` answers
    RTSP `401 Digest` and TCP 37777 (the NVR's own, with 80/443/554-style web ports closed except
    RTSP). The outage repeats on an exact 10 s period (13:36:53, :37:03 … 14:45:35, :45:45 …), the
    dropped hosts rotate in blocks (e.g. .101–.106, then .107/.108/.200), and .200 itself drops in
    some windows, so the NVR (or its built-in switch) is now the main suspect, not the Jetson.
  - **Open:** not yet located on the switch. Checks: loop/STP, a broadcast storm, PoE budget, a
    duplicate IP, the cable/port to the Jetson, or another host on the same switch.
- **Limitations:**
  - A full `install-jetson-edge.ps1` run with the VNC bundle has not been run end to end; only the
    standalone script was run on 81.230.
  - tl5's own x11vnc is still inactive and untouched.
  - The `.deb` files are git-ignored, so the bundle needs `artifacts/jetson-vnc-debs/` locally,
    or `-SkipVnc`.


### 2026-10-27 (ai-service: Logic Generator repointed from llama.cpp direct to the Bifrost LLM gateway) — Completed

- **Request:** "เข้าไปเปลี่ยนในโปรเจค AI_PLATFORM หน่อยสิ เหมือน frontend-v2 ใช้ llm อยู่" — found the real call site
  is `ai-service` (`internal/usecase/quicksetup`, `GenerateLogicCode`), not `frontend-v2`: Quick
  Setup's "Generate Code" step is fully backend-mediated, per `CLAUDE.md`'s "no component calls the
  AI backend directly" — no change was needed, or made, in `frontend-v2`.
- **What changed:** `LOGIC_GENERATOR_BASE_URL` went from `http://192.168.100.26:8080/v1` (direct to
  the company llama.cpp worker, no governance) to `https://llm.dxfa.srt/v1` (the same gateway
  `deploy/LLM_GATEWAY_HTTPS.md` documents, now itself repointed from llama.cpp direct to an LLM
  gateway — see that doc's 2026-10-27 note for the gateway-side change and verification).
  `LOGIC_GENERATOR_MODEL` gained the gateway's provider prefix: `qwen3.8-27b` -> `llama/qwen3.8-27b`.
  `ai-service/.env.example` documents both and that `LOGIC_GENERATOR_API_KEY` must now be a gateway
  virtual key. A dedicated virtual key (`svc-ai-platform-logic-generator`, 120 req/min, expires
  2027-04-30) was issued on the gateway for this service and handed to the user out of band — not
  committed anywhere, per the Security Baseline.
- **Verification:** `go build ./...`, `go vet ./...`, `go test ./...` all pass (no Go source
  changed — this is a config-template and doc change only; `logic_test.go` constructs its own
  `httptest.Server` with literal test values and does not read `.env.example`).
- **Deployed and verified on the real host (2026-10-27).** `192.168.100.5` already resolved
  `llm.dxfa.srt` and trusted the Root CA (`deploy/cert/install-cert-linux.sh` had already been
  applied there). Backed up `~jmadmin/.env` to `.env.bak-1.10.32-llm-gateway-20261027T015217Z`,
  replaced only the three `LOGIC_GENERATOR_*` lines (byte-exact match, diff-checked against the
  backup), recreated `jmadmin-ai-service-1` (`docker compose up -d --no-deps ai-service`) so the
  new env took effect. Logs show a clean restart and normal traffic immediately after (edge
  dashboards, heartbeat, job pull, all 200). A real chat completion issued from `.5` itself through
  the full path (`.5 -> llm.dxfa.srt -> .9 -> .13 -> Bifrost -> llama.cpp`) returned HTTP 200 with
  usage stats.
- **Incident during this change:** a masking command run against the *old* `LOGIC_GENERATOR_API_KEY`
  (the raw llama.cpp key being retired by this change) had a grouping bug and printed the real value
  once into the agent's own output before the mistake was caught; subsequent reads used a
  dummy-value-tested redaction helper instead. That old key is no longer used anywhere after this
  change, but since it was displayed, whoever owns llama.cpp's key list should treat it as exposed
  and rotate it independently of this change.
- **Limitations:** the full Quick Setup "Generate Code" user flow (through a real project/workflow
  draft) was not exercised — verification was the direct HTTP call the Go client makes, not the
  feature end to end through the UI.


### 2026-11-11 (Edge installer: internal DNS only) - In Progress

- Request: use only DNS 192.168.100.9 in the Jetson Edge installer.
- Implemented in deploy/install-jetson-edge-remote.sh, including the reused-bundle path:
  NetworkManager global DNS overrides DHCP/manual DNS, systemd-resolved clears prior
  global DNS and disables fallback, and resolv.conf uses its local stub. Reloading
  configuration does not cycle network interfaces. Installation rejects unexpected
  effective upstream DNS or missing DNS.
- Verified: full installer bash syntax on the Jetson, plus isolated mocked-command
  checks for internal-only DNS (pass), another upstream (rejected), and no upstream
  (rejected). No live network configuration was changed by these checks.
- Pending: privileged installer run and post-reboot verification on a Jetson. Existing
  192.168.81.230 resolves tianyan.ai through 192.168.100.9 and HTTPS returns 200, but
  this does not validate the newly added installer integration.


### 2026-11-11 (Edge 192.168.76.97 preview failure) - In Progress

- Diagnosed Camera node's 20-second frame timeout on Agent 1.9.39. Camera ingest
  remains streaming at 10 FPS. Two local shared-preview WebRTC receiver tests
  complete ICE but receive zero RTP and zero frames, bypassing backend/frontend.
- Positive control with the same receiver and a synthetic H.264 sender receives
  media and decodes three frames. Service and Workflow remain active afterwards.
- The Edge native preview media path is implicated; exact defect and regression
  provenance are not proven. No runtime/service restart, binary or config changes.
- Follow-up: authorized controlled restart/retest, then targeted native diagnosis
  and Jetson build/verification if needed. Evidence and limitations are recorded
  in docs/edge-preview-76-97-2026-11-11.md.


### 2026-11-11 (Edge Agent 1.9.41: late Workflow preview joins) - In Progress

- Implemented: H.264 preview reuses an existing Workflow decoder and a shared
  bounded-GOP H.264 encoder so joining mid-stream does not wait for the camera's
  next SPS/PPS/IDR. Preview-only H.264 keeps passthrough; no extra RTSP connection
  or decoder is opened. Encoder is released after the last viewer.
- Version: platform 0.1.63, Edge Agent 1.9.41; Agent ARM64 checksum recorded in
  platform-version.yaml. Native built on ASUS Orin Nano / DeepStream 7.1 without
  optional MVS SDK; Agent, native and bundle checksum sidecars are under artifacts/.
- Verified on Jetson with model-free synthetic Workflows: original runtime fails
  long-GOP join with ICE completed and zero frames; candidate passes H.264 long-GOP,
  H.265, and H.264 passthrough with two concurrent viewers across two cycles.
  First H.264 frames arrive in about 2.0s and 0.26s. Exactly one upstream connection;
  two viewers share one encoder per cycle; passthrough uses no encoder.
- Added reusable local-preview and synthetic-join tools using the existing WebRTC
  test viewer. Update helper checks both binaries, backs them up, requires real
  decoded preview frames, and restores both binaries if verification fails.
  Isolated installer success/rollback tests and staged bundle checksums pass.
- Go vet and ARM64 build pass. Full tests fail only the unchanged fixed-date
  TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk; all others pass with
  that test explicitly skipped. Not repaired as part of this native change.
- Pending: user runs staged privileged installer on 192.168.76.97, then real camera
  and frontend Camera node verification. No production service restart, registry
  push or release publication. Extra CPU encoding while viewing on Orin Nano is
  documented. Release remains false; automatic update key is still unprovisioned.
- Details and install command: docs/edge-agent-1.9.41.md.


### 2026-11-11 (1.9.41 installed on 192.168.76.97; real preview verified)

- User ran staged privileged updater. Service started at 12:33:11 Asia/Bangkok;
  installed Agent and native hashes both match the 1.9.41 bundle.
- Real order-cam1 preview now passes independently: 10 decoded frames, first
  frame in 1.56 seconds. Camera remains streaming at 10 FPS, Workflow is assigned
  and running, Agent active with zero restarts since startup.
- Frontend Camera node confirmation is still pending; no browser session was
  available to verify it. Full release/fleet publication remains out of scope.


### 2026-11-11 (Edge 1.9.41 staging on 192.168.81.230) - In Progress

- User requested the same upgrade. Confirmed matching ASUS Orin Nano / L4T 36.4.4,
  no missing candidate libraries and no change to optional MVS linking (absent).
  Bundle uploaded and checksums verified; native self-tests pass on the target.
- Pre-update test-cam preview fails and there is no running Workflow. Updated
  installer readiness to accept idle configured cameras, since preview creates
  shared ingest on demand. Default frame verification and rollback remain enabled;
  explicit --skip-preview supports devices whose cameras already fail beforehand.
- Isolated success, rollback and explicit-skip installer checks pass on .81.230.
- Pending: user runs staged installer with sudo. Installed binaries remain old;
  camera media is unverified. No live restart or configuration change performed.


### 2026-11-11 (Camera LAN .81.230: duplicate .1.110; selected .1.220) - In Progress

- Confirmed Edge .81.230 now runs both 1.9.41 binaries. RTSP DESCRIBE .1.108
  authenticates with user-supplied credentials, returns H265 at 20 FPS. Shared
  preview decodes intermittently (10 frames, first at 18.33s).
- Root handshake/ARP diagnostic proves another MAC 40:7a:a4:ad:89:7d claims
  .1.110, conflicting with Edge eth1 MAC 08:bf:b8:88:2a:25. Failed connections
  transmit SYNs but receive no SYN-ACK; cameras/NVR fail together.
- User selected .1.220. Prepared guarded root helper, ARP probes before assignment,
  backs up old address, changes only eth1 IPv4.addresses, retains office .81.230,
  gateway/routes/DNS, and restores old settings on apply/check failure. Isolated
  success, rollback and occupied-address tests pass.
- Pending: user executes sudo python3 /home/edge/set-camera-lan-220.py, then verify
  new address and stable repeated camera TCP/authentication/decoded preview.
- Evidence: docs/edge-camera-lan-81-230-2026-11-11.md.


### 2026-11-11 (Camera LAN .81.230: .1.220 applied and verified)

- User applied the selected eth1 address .1.220/24; NetworkManager persistence
  and route source confirmed. Office management .81.230 remains unchanged.
- All eight cameras and NVR pass follow-up TCP probes: 36/36, mostly 1-3ms.
  Shared test-cam preview passes twice (11/12 frames; first frames 5.43s/2.69s).
- User-requested credential test returns authenticated RTSP DESCRIBE 200 for all
  eight cameras .101-.108, all H265. No stored camera credentials changed.
- Duplicate-IP remediation verified. Simultaneous eight-camera decoding and
  frontend viewing remain untested; conflicting device identity not established.

### 2026-11-11 (Phase 9.6: signed manual and auto Edge updates) - In Progress

- Candidate versions: platform 0.1.64, Edge 1.9.42, AI Service 0.1.21, frontend 0.1.28.
  Production signing identity is not provisioned; final artifact checksum is deliberately null.
- Accepted ADR 010. Added immutable signed Agent/native pair bundles, offline release CLI,
  manual root bootstrap and public-key build helper. No private keys or production artifacts added.
- Backend migration 037, System Admin publication/policy/manual requests, persistent jobs/audit,
  numeric compatible auto selection, one active job per Edge, bounded authenticated reports,
  capability/key/guard gating and short-lived private HTTPS downloads are implemented.
- Agent defers preview, deployment transitions and unhealthy ingest; auto also waits for idle
  Workflows. Durable pair journal and independent guard restore both binaries on partial swap,
  power interruption, crash loop or failed native verification. Fixed legacy verification test race.
- Admin Edge Registry now offers signed publication, Manual/Auto when idle policy, confirmed
  Update now, explicit downgrade and polling job status using existing authenticated API client.
- Verified: PostgreSQL 16 isolated schema (migration twice, 8 racing requests -> 1 active job,
  cross-device/wrong-version reports rejected, terminal immutable, audit); five real Linux guard
  tests; Go backend race/vet/build; Agent race/vet/build (known pre-existing fixed-date Event test
  excluded); ARM64 cross-build; frontend production build, typecheck, scoped lint and 60 tests.
- Pending: trusted production key provisioning, final immutable signed artifacts and checksums,
  migration/API/UI deployment, one-time bootstrap and update/rollback/spool/camera/Workflow
  acceptance on a spare Jetson, authenticated browser checks, then approved canary rollout.
  Devices .76.97 and .81.230 retain 1.9.41. No production service restart or migration executed.
- Runbook: docs/edge-agent-updates.md. Phase remains In Progress pending hardware acceptance.

### 2026-11-17 (Primary pose model: any YOLO task may hold the primary slot) - In Progress

- Request: the Model node could only be a secondary pose model; a primary had to be `detect`.
  Decision (user): the primary model may be any supported task; pose primary runs on every frame
  like detect, no tracking for now, and its Event shape is the existing secondary pose shape.
- Candidate versions: platform 0.1.65, Edge 1.9.43, AI Service 0.1.22, frontend 0.1.29.
- ai-service: normalization no longer forces `task=detect` on a primary (only defaults an empty
  task); validation drops `unsupported_primary_task` and rejects `track=true` on any pose model.
  Quick Setup context, prompt and synthetic dry-run events understand a pose primary
  (`event.models["<key>"] = {"task":"pose","people":[...]}`, no detect entry, no zone events).
- Edge (Go): the manifest forces the tracker off for a pose primary.
- Native runtime: a pose primary uses the same nvinfer pose config (full frame, tensor output)
  and the existing pose parser; `emit_primary_pose_metadata` mirrors the detect primary's rate
  limit (5/s) and one empty-scene event after 1 s without people. The primary's detect entry is
  omitted from event.models when the pose model is the primary.
- Frontend: Model Task is selectable on a primary stage; tracking is cleared for pose; only a
  detect primary is offered as a secondary model's trigger source.
- Verified: ai-service build/vet and full `go test ./...` pass; new tests for primary pose
  validation, tracked-pose rejection (made to fail on purpose once), normalization, Quick Setup
  synthetic events. Edge `go build`/`vet` and the manifest tests pass (tracker invariant
  also broken on purpose once). Frontend `tsc --noEmit` clean, 60 tests pass.
- NOT verified: the C++ runtime change has not been compiled (no DeepStream toolchain on this
  machine) or run on a Jetson; per `rule.md` it is not verified until it is. Needed on device:
  build, a pose primary on a real camera (events carry people, empty-scene event, FPS), and that
  a detect-primary + secondary-pose Workflow is unchanged.
- Pre-existing failures, unrelated: edge `TestLocalEventStoreKeepsOnlyTheWindowInMemoryAndOnDisk`;
  ai-service `TestDryRun*`/`TestGenerateLogicCodeRunsTheDryRun` (the Python dry-run harness fails
  on this Windows interpreter).
- Limits: Image Measure still references only a primary detect or secondary pose model (a pose
  primary is not yet a valid reference); a camera still requires one zone although a pose primary
  never fires zone events; no tracking for pose; secondary trigger requires a detect primary.
- Deployed 2026-11-17: ai-service 0.1.22 on 192.168.100.5 (migrations already current, 39 files;
  Edge release public key installed from the local secrets file; health OK, Edge heartbeats and
  Event ingest accepted after restart) and frontend-v2 0.1.29 on 192.168.100.6 (healthy, gateway
  200). The registry push failed (no docker login on the build machine), so both images were
  shipped with `docker save | gzip | ssh docker load`. Edge Agent 1.9.43 NOT deployed: the native
  pose-primary path is still unbuilt/unverified, so a pose-primary Workflow validates now but an
  Edge on the old runtime would emit no Events for it. Rollback: `docker-compose.prod.yml.bak-0.1.21`
  and `.env.bak-0.1.21` on 100.5, `docker-compose.yml.bak-0.1.28` on 100.6 (old images remain).

### 2026-11-17 (Zone editor frame at the camera's own resolution) - In Progress

- Problem: the zone editor's "Capture frame" decoded one frame from the WebRTC preview, which the
  native runtime caps at 1280x720 / 2 Mbps (x264 software on Orin Nano), so a 2K camera looked soft.
- Added preview mode `still` (raw preview at source resolution, 8 Mbps) end to end: ai-service
  accepts `mode=still` (domain/usecase/handler enum), the Agent forwards it, the native
  `ensure_preview_transcode(full_resolution)` skips the 720p cap, and `useCameraFrame.capture`
  requests it (JPEG quality 0.92). Live view and every other viewer stay at 720p.
- Candidate versions: platform 0.1.66, Edge 1.9.44, AI Service 0.1.23, frontend 0.1.30.
- Verified: ai-service build/vet and livepreview + handler tests (the still rule made to fail on
  purpose once), Edge build/vet and tests, frontend `tsc --noEmit` and 60 tests.
- NOT verified: the C++ change is not compiled or run on a Jetson. Needed on device: the grab on
  cam02-curing-unit3 (H.265, 2K) returns a 2560x1440 frame, x264 at that size keeps up for the
  ~2 s of a grab, and a normal preview afterwards is still 720p.
- Limits: the transcode is shared per camera, so a still that starts while another viewer already
  holds the 720p transcode gets 720p, and a viewer joining during a still briefly gets full size.
  Nothing deployed: needs ai-service 0.1.23 + frontend 0.1.30 + Edge 1.9.44.

### 2026-11-17 (Pose people inside camera zones: per-person `zones`) - In Progress

- Use case: a primary pose model finds several people and records those standing inside zones.
  A pose primary attaches no objects, so the native zone events (which key on tracked objects)
  never fire for it; membership has to come with the pose result itself.
- Native runtime: every person in `event.models.<pose>.people[]` now carries `zones`, a list of
  `{id, name}` for each camera zone the person stands in. The anchor is the bottom-centre of the
  box mapped back from the 640x640 letterbox to the mux frame (the zone-event anchor). Existing
  bbox/keypoint values are unchanged (still letterbox space, as before).
- ai-service: `zones` is a known person field for the Quick Setup contract, the prompt explains it
  (never test coordinates against zone shapes in Python), and synthetic people carry it.
- Candidate versions: platform 0.1.67, Edge 1.9.45, AI Service 0.1.24.
- Edge 1.9.44 (still-mode capture) was installed on 192.168.81.230 by the user at 13:20; 1.9.45 is
  built and staged next. The first 1.9.44 install attempt rolled back automatically because the
  bundle lacked `webrtc_test_viewer.py` (bundle error, fixed; both binaries were restored).
- Verified: ai-service build/vet/tests incl. new contract test (made to fail on purpose once).
  NOT verified: the zones C++ on a real camera (compiled on the Jetson only).
- Limits: membership is per frame with no dwell or debounce; the project needs a pose model
  version imported (the editor warns "no trained model versions"); the camera node still needs
  at least one zone.

### 2026-11-17 (Pretrained YOLO26 pose models seeded into every project) - In Progress

- Request: official Ultralytics models usable without training. Scope chosen by the user: pose only
  (the Edge runtime has no parser for seg/classify/OBB/semantic/depth yet), delivered by seeding
  every project automatically.
- Downloaded (2026-11-17, https://github.com/ultralytics/assets/releases/download/v8.4.0/):
  `yolo26n-pose.pt` (7,878,574 B) and `yolo26s-pose.pt` (24,151,790 B), kept under
  `artifacts/pretrained/pose-yolo26/` (git-ignored). Zip magic checked; not yet loaded by
  Ultralytics. Licence: AGPL-3.0 (Ultralytics).
- ai-service 0.1.25: `CatalogSeeder` (`usecase/model/catalog.go`) uploads each checkpoint once to
  `models/pretrained/catalog/<file>` and adds a pretrained model version (`task_type=pose`,
  `keypoint_count=17`, `class_names=["person"]`) to every project that lacks it, at startup and
  after each project creation. Idempotent by version name; a missing weights file is skipped.
  The existing `pretrained_models` library/`use-pretrained-model` route was not usable for this: it
  forces `task_type=detect` and stores no metadata.
- Weights are read from `PRETRAINED_DIR` (default `/app/pretrained`), mounted read-only from
  `./pretrained` by `docker-compose.prod.yml`; the host directory is not created by the service.
- Verified: ai-service build/vet and full test suite (new tests: idempotent seeding, shared
  upload across projects, missing file; the idempotency check made to fail on purpose once),
  compose security test.
- NOT done: deployment (needs `~/pretrained/*.pt` on the backend host first), and a real Edge
  engine build of these two checkpoints. A checkpoint has not been opened with Ultralytics.
- Deployed 2026-11-17 14:05: ai-service 0.1.25 on 192.168.100.5 with `~/pretrained/yolo26{n,s}-pose.pt`
  (SHA-256 matches the downloads), shipped with `docker save | ssh docker load` (registry push has
  no credentials here). Log: "catalog checked for 3 projects"; ai_db has both pretrained pose
  versions in each of the 3 live projects (curing-detection, mixing-chemical-out, size-mark-
  detection); the 11 soft-deleted projects were correctly skipped. Backups on the host:
  `docker-compose.prod.yml.bak-0.1.22`, `.env.bak-0.1.22`. Frontend 0.1.30 and Edge 1.9.45 are not
  deployed. Still open: a real TensorRT engine build of these checkpoints on an Edge.
- Deployed 2026-11-17: frontend-v2 0.1.30 on 192.168.100.6 (zone editor frame via preview mode
  `still`); healthy, gateway 200; rollback `docker-compose.yml.bak-0.1.29` (0.1.29 image remains).
  At 2K the frame needs an Edge on 1.9.44+ (81.230 has it); the zones field needs 1.9.45.

### 2026-11-18 (Edge 192.168.81.230 reinstalled on Jetson Orin NX 16GB; 1.9.45 installed) - Completed

- The device was swapped for an ASUS PE1100N / Jetson Orin NX 16GB (15.6 GB RAM, 8 cores, L4T
  36.4.4) and reinstalled at 1.9.42 (hostname jetson-desktop; the 8 cameras are still configured).
  That is why the zone editor failed with "unsupported preview mode": the old native runtime does
  not know preview mode `still`. SSH key login was gone; password login was used (key not re-added).
- Built the native runtime on the device (cmake, 0 errors; same SHA-256 as the Nano build) and
  installed Edge 1.9.45 with the staged `install.sh`: preview check PASS (10 frames, first frame
  7.7 s on cam01-curing-unit3). The backup of the 1.9.42 binaries is under
  `/var/lib/edge-agent/backups/preview-1.9.45-20261118-125851`.
- Open: the 2K still and `person.zones` have not been exercised from the browser yet; the pose
  Workflow deployment (TensorRT engine for the YOLO26 checkpoints) is still to be retried on this
  16 GB device, where the earlier "signal: killed" build may no longer occur.

### 2026-11-18 (Native crash with pose at batch 8 fixed; pose skeleton overlay in the live view) - In Progress

- Crash: after the engine build, `ai-edge-ingest-manager` segfaulted ~3 s after the pose branch
  attached and was restarted every 30 s (Orin NX 16GB, 8 cameras, batch 8). Cause, confirmed in
  DeepStream's own source on the device (`gstnvinfer_meta_utils.cpp`: `out_buf_ptrs_host[i]` is
  already the frame's slice, host buffer + elements x size x frame index): `pose_people_for_frame`
  added `frame->batch_id` again, reading past the buffer for frames 4-7. Fixed (no extra offset).
  It also made secondary-pose results of every camera after the first wrong (pre-existing).
  Edge 1.9.46 with the fix was installed by the user at 13:43:11: 0 segfaults since, ingest
  process stable. The 6 events seen at 13:36 came from the buggy build and are not trusted.
- Overlay: the live view drew only detect `objects`, so a pose model showed nothing. The native
  `preview_overlay` now carries `people` (`bbox`, `in_zone`, `keypoints [[x,y,confidence]]`, letterbox
  undone) for a pose primary; the frontend draws a COCO-17 skeleton (amber when the person's feet are
  in a zone, green otherwise) via `lib/poseSkeleton.ts` (+tests; bone rule made to fail once).
  Backend and agent relay the overlay JSON untouched, so only native + frontend changed.
- Candidate versions: platform 0.1.70, Edge 1.9.47, frontend 0.1.31 (ai-service unchanged, 0.1.25).
- Verified: frontend `tsc --noEmit` clean, 64 tests pass; the native overlay code compiles on the
  Orin NX (0 errors, 0 warnings in `inference_pose.ipp`). NOT verified: the overlay on a live
  camera, and Edge 1.9.47 is not installed (bundle: `artifacts/edge-update-1.9.47`, native binary at
  `~/build-1.9.47/deepstream-runtime/build/ai-edge-ingest-manager` on 192.168.81.230).
- Limits: overlay is for a pose PRIMARY only (a secondary pose's tensors are not available at the
  overlay probe); it is shown in AI preview mode with a running deployment.
- Deployed 2026-11-18: frontend-v2 0.1.31 on 192.168.100.6 (pose skeleton overlay in the live view);
  healthy, gateway 200; rollback `docker-compose.yml.bak-0.1.30` (0.1.30 image remains). The overlay
  needs Edge 1.9.47 (not installed yet); with older Edges the live view is unchanged.

### 2026-11-18 (Live preview: NACK/RTX so a lost packet no longer freezes the picture) - In Progress

- Symptom: on the live view the video froze while the pose skeleton kept moving. The overlay
  arrives over the backend signalling path, the video over WebRTC/UDP, so they fail separately.
  Edge stats for the cam04 session: browser_lost 626 of 15,199 packets (~4%), pli=85, nack=0; five
  preview sessions were open at once (cam01-04 from another page plus this one). Load was fine
  (NVENC in use, ~1 core for the ingest process, RTT ~2 ms).
- Fix (Edge 1.9.48, platform 0.1.71): `build_preview_session` sets `do-nack` on the webrtcbin
  transceiver, so the offer carries rtcp-fb nack + RTX and lost packets are resent. Looked up by
  property name; an older GStreamer logs that NACK is unavailable. The MVS/GigE preview path is
  not changed.
- Verified: on the Orin NX (GStreamer 1.20.3) the real `WebRTCTransceiver` accepts do-nack; the
  native runtime compiles (0 errors, 0 warnings in webrtc_preview.ipp). NOT verified: install and
  the before/after `browser_lost`/`pli`/`nack` numbers on a live session.
- Next (planned with the user): send the overlay over a WebRTC data channel with frame PTS.

### 2026-11-18 (Live overlay over a WebRTC data channel, clocked by video frames) - In Progress

- Native (Edge 1.9.49, includes the 1.9.48 NACK change): an AI preview session creates an
  unordered, no-retransmit `overlay` data channel before its single offer. Once the channel is
  OPEN, `emit_preview_overlays` sends the overlay metadata on it and skips the stdout -> agent ->
  backend relay; before that, or without SCTP, the old relay is used. The overlay subscription
  holds a ref on the channel (`erase_overlay_subscription` releases it); the streaming thread takes
  its own ref per send. Overlays also carry `frame_pts_ns` for a later exact frame match.
- Frontend 0.1.32: `useCameraLivePreview` reads the channel (`lib/liveOverlay.ts` validates each
  message) and then ignores relayed overlays; `LiveMonitorView` updates the drawn overlay only on
  presented video frames (requestVideoFrameCallback), so a stalled video stalls the overlay too.
  Works with older Edges (relay path) and older browsers (latest overlay shown directly).
- Platform 0.1.72. Backend and agent unchanged (the SDP just gains an application m-line).
- Verified: SCTP and webrtcbin data channels work on the Orin NX (GStreamer 1.20.3); native
  compiles (0 errors); frontend `tsc --noEmit`, eslint and 66 tests pass (parser test made to fail
  once). NOT verified: a live session over the channel, and NACK numbers. Bundle:
  `artifacts/edge-update-1.9.49` + `~/build-1.9.49/.../ai-edge-ingest-manager` on 192.168.81.230.
- Limits: not exact frame matching yet (overlay advances with video frames but is the newest
  overlay, not the one for that frame); an already-open tab on an old frontend loses the overlay
  once the Edge switches to the channel (reload fixes it). MVS/GigE preview unchanged.
- 2026-11-18 regression after installing Edge 1.9.49 on 192.168.81.230: every live preview failed in
  the browser with "a=rtpmap:96 rtx/90000 Duplicate payload type". With do-nack, webrtcbin
  (GStreamer 1.20.3) gave RTX payload type 96, the same as our fixed H.264 pt. Fix (Edge 1.9.50,
  platform 0.1.73): H.264 preview payload type 102. Not reproduced in a standalone harness (the
  test script crashed before producing an offer), so the fix is inferred from the browser error;
  it is verified only once a live preview connects. Rollback if it does not: reinstall
  `~/edge-update-1.9.47` (no NACK) on the device.
- Deployed 2026-11-18: frontend-v2 0.1.32 on 192.168.100.6 (overlay over the data channel, overlay
  clocked by video frames); healthy, gateway 200; rollback `docker-compose.yml.bak-0.1.31`.
  Edge 1.9.50 is staged in `/home/edge/edge-update-1.9.50` on 192.168.81.230 (checksums OK) for the
  user to install with sudo.

### 2026-11-18 (Run inference every N frames: Model node option to cut GPU load) - In Progress

- Why: on the Orin NX 16GB with 8 cameras the GPU sat at 99% (tegrastats GR3D_FREQ), junction/GPU
  temperature ~98 C and CPU clocks dropped, with pose (YOLO26s-pose, 23.9 GFLOPs) run on every
  frame of every camera. Also 730 events in 10 min and `[evidence] queue full` x547 from a logic that
  records every frame (separate fix: record on change).
- Model node config `every_n_frames` (1-30, default 1): run the model on 1 of N frames. Estimated
  cut in model GPU load ~Nx (from FLOPs; NOT measured). Flow: ai-service validates it (whole number
  1-30) and lists it in the tool schema; the Edge manifest turns it into nvinfer `interval` = N-1
  (`DeepStreamInference.Interval` -> control op `interval` -> `interval=` in the generated nvinfer
  config). Works for detect and pose, primary and secondary.
- Frontend: Model node field "Run Inference Every N Frames". Frames between inferences carry no
  detections, so `LiveMonitorView` holds a non-empty overlay for 600 ms before clearing it
  (`shouldHoldOverlay`), instead of blinking at the inference rate.
- Candidate versions: platform 0.1.74, Edge 1.9.51, ai-service 0.1.26, frontend 0.1.33.
- Verified: Edge/ai-service build, vet and tests (interval conversion made to fail on purpose once);
  frontend `tsc --noEmit`, eslint and 67 tests; native compiled on the Orin NX (0 errors; the one
  warning in control_handlers.ipp is a pre-existing unused MVS function). NOT verified: the GPU
  reduction, and a run with interval > 0 on a live deployment. Bundle: `artifacts/edge-update-1.9.51`
  + `~/build-1.9.51/.../ai-edge-ingest-manager` on 192.168.81.230. Not installed (a deploy's engine
  build was running; installing restarts the agent and would kill it).
- Limits: with a detect primary and no tracker, the overlay between runs relies on the 600 ms hold;
  Events/zone logic still see every frame (frames without inference simply carry no objects).
- Deployed 2026-11-18 15:19: ai-service 0.1.26 on 192.168.100.5 (migrations current, health OK, no
  panic in the log; rollback `docker-compose.prod.yml.bak-0.1.25` + `.env.bak-0.1.25`) and frontend-v2
  0.1.33 on 192.168.100.6 (healthy, gateway 200; rollback `docker-compose.yml.bak-0.1.32`). The
  "Run Inference Every N Frames" setting only takes effect on an Edge running 1.9.51 (staged at
  `artifacts/edge-update-1.9.51` + `~/build-1.9.51` on 192.168.81.230, not installed).

### 2026-11-18 (Zone editor frame grab times out in full-resolution "still" mode) - In Progress

- Symptom: "Timed out waiting for a frame from the camera" in the zone editor (Edge 1.9.50, frontend
  0.1.33). Edge log: the `mode=still` session attaches, NVENC runs at source resolution, the first
  H.264 frame is produced and the user's browser reports receiving packets (loss 0.2-0.5%, NACKs
  answered), yet no frame reaches `grabFrame` within the 20 s deadline.
- Control test in a real Chromium (the Edge's own unauthenticated page `http://<edge>:9090/live`,
  raw 720p): connected, `framesDecoded=47`, `frameWidth=1280`, 0 lost, codec H264 pt=102
  (profile-level-id 42e01f) + RTX pt=96 apt=102. So payload type 102, NACK/RTX and the SDP are fine at
  720p; the failure is specific to the 2K still stream (or to this user's path). Root cause NOT found.
- Mitigation (frontend 0.1.34, platform 0.1.75): the still grab now has a 10 s deadline and, on
  timeout or a failed session, retries once on the standard raw preview (20 s) so zones can always be
  drawn. Typecheck, eslint and 67 tests pass; the hook's timer logic has no unit test and is NOT yet
  exercised in the app.
- To find the cause: capture `inbound-rtp` stats (`framesReceived`, `framesDecoded`, `decoderImplementation`)
  in the user's browser during a still grab; suspects are a decoder limit at 2560x1440 for a
  42e01f (Level 3.1) negotiation, or RTX recovery of the large keyframe burst (8 Mbps).
- Deployed 2026-11-18: frontend-v2 0.1.34 on 192.168.100.6 (still grab falls back to the raw preview);
  healthy, gateway 200; rollback `docker-compose.yml.bak-0.1.33`. Not yet exercised in the app.
