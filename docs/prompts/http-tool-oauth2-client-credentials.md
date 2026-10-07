# Prompt: OAuth2 client-credentials auth for the workflow HTTP tool

Paste everything below the line into a coding agent started in the repository root
(`E:\Projects\AI_PLATFORM`). It was written 2026-09-30 from a read-only look at the code; every
file reference must be re-verified (see "Trace first").

---

## Task

Add an **OAuth2 client-credentials** authentication mode to the workflow **HTTP tool**, so a
workflow can call an API protected by Factory IAM with

```python
tools.http.get("threadline", "/api/v1/machines/01/sizemark-ocr")
```

and the Edge obtains, caches and renews the access token by itself. Today the HTTP tool only
supports a static `auth_header` (`edge-agent/python_tools/tools.py`, `HTTPTool`), which stops
working after 15 minutes because IAM access tokens are short-lived.

Do not redesign the platform. Change the smallest coherent surface, keep `auth_header` working
exactly as before, and stop and ask if a documented contract conflicts with this task.

## Read first (project rules)

1. `AGENTS.md`, then `PROJECT_STATUS.md`, `ARCHITECTURE.md`, `docs/adr/002-gateway-and-auth-boundaries.md`.
2. Subsystem guides for what you touch: `edge-agent/CLAUDE.md`, `ai-service/CLAUDE.md`, `frontend/CLAUDE.md`.
3. `docs/compatibility.md` and `docs/releasing.md` (contract/version rules), `ai-service/docs/workflow-api.md`.

## Facts about the token provider (Factory IAM)

- Token endpoint: `POST {iam}/oauth/token`, HTTP Basic auth with the service account
  `client_id:client_secret`, form body `grant_type=client_credentials&audience=<SOFTWARE_CODE>`.
  Dev example: `http://192.168.100.11:7300/oauth/token`, audience `THREADLINE`.
- Success: JSON `{"access_token": "...", "token_type": "Bearer", "expires_in": 900, ...}`.
  Service-account tokens last 15 minutes and have **no refresh token**: renewal means asking again
  with the same client credentials. `expires_in` is authoritative, do not hard-code 900.
- The API then expects `Authorization: Bearer <access_token>`. It answers 401 for a missing,
  expired or wrong-audience token and 403 for a missing permission (403 must not trigger renewal).
- IAM rate-limits token requests (about 300/minute per client IP), so tokens must be cached and
  shared, never fetched per call.
- Never log or persist tokens, client secrets or the Authorization header.

## Required behaviour

Config on an HTTP tool node (keep existing `base_url`, `timeout_seconds`, `health_check_*`,
`auth_header`):

| Field | Meaning |
|---|---|
| `auth_type` | `"header"` (default when absent; today's behaviour) or `"oauth2_client_credentials"` |
| `oauth_token_url` | full IAM token URL |
| `oauth_client_id` | service account client id |
| `oauth_client_secret` | **secret** field, provided through the existing `${KEY}` secret-binding mechanism, never a literal in the workflow definition |
| `oauth_audience` | value for the `audience` form field |

Runtime rules in `HTTPTool` (`get`, `post`) and in the HTTP health-check loop:

- Token cached **in memory only**, per process and per `tool_key`; renew when less than 60 s remain.
- Renewal is **single-flight** and thread-safe (the health loop runs in its own thread and the
  workflow may call concurrently): concurrent callers must produce one token request.
- If the API answers **401**, discard the cached token, fetch a new one and retry the request
  **once**. Do not retry on 403, 404 or 5xx here.
- Every network call has a timeout (use the tool's `timeout_seconds`). A failure to obtain a token
  raises a clear error naming the tool key and HTTP status, **without** the secret, token or full
  headers; it must not corrupt stdout (stdout is reserved for the NDJSON runner protocol, log to stderr).
- TLS and proxy behaviour must stay as today (do not weaken certificate verification; keep the
  existing `AI_HTTP_TOOL_ALLOW_INSECURE_TLS` opt-in semantics). The token request should follow the
  same proxy/NO_PROXY rules as the tool's own requests, and dev IAM is plain HTTP, which must work
  for a dev token URL.
- Tool health state (`AI_TOOL_HEALTH_DIR` files, local status API) must not contain tokens or secrets.

## Trace first (facts I could not confirm; report them in your plan)

1. **Where is `${KEY}` resolved** (deployment `secret_bindings` -> Edge -> the Python tool config)?
   I found `secret_bindings` stored in `ai-service` (`domain/workflow.go`, `postgres_workflow.go`,
   `workflow_handler.go`) and the `${KEY}` UI (`frontend/components/workflow/tools/SecretBindingInput.tsx`),
   but no place that substitutes values on the Edge. If bindings are not actually resolved for tool
   configs today, that is a prerequisite and a contract conflict: stop and report before building on it.
2. Which frontend owns the workflow editor: `frontend/` (has `components/workflow/tools/*`) or
   `frontend-v2/`. Change only the one that does; note the other.
3. Whether `ai-service` validates, whitelists or redacts tool config keys, and how `secretFields`
   in `frontend/components/workflow/tools/registry.ts` are treated when a workflow is saved,
   published, returned by the API and sent to the Edge (the secret must not be stored in clear text
   or returned to the browser).
4. How published definitions reach the Edge (`edge-agent/workflow_source.go`) and whether new config
   keys pass through unchanged into `configure_workflow` in `tools.py`.

## Expected changes (adjust after tracing)

- `edge-agent/python_tools/tools.py`: token provider + `HTTPTool` changes, health loop uses it.
- Frontend tool editor: `HttpToolProperties.tsx` (auth type selector; OAuth fields shown only for
  that type; client secret via `SecretBindingInput`), `registry.ts` (`defaultConfig`, `validate`,
  `secretFields` including `oauth_client_secret`), `definition.ts` if config is normalised there.
- `ai-service`: only if tracing shows validation/redaction that would drop or leak the new fields.
- Docs: `ai-service/docs/workflow-api.md` / `frontend/docs/workflow-api.md` (HTTP tool config),
  `docs/compatibility.md` if the Edge/workflow contract changes, and a short ADR
  (`docs/adr/006-...`) if the secret-handling or contract decision is non-trivial.
- Versions: follow `docs/releasing.md` / `platform-version.yaml`; a new optional config field with
  a backwards-compatible default should not force a breaking bump. Do not release or deploy.

## Tests (required)

Python (follow the existing `edge-agent/python_tools/test_*.py` style; use a fake/mock transport, no
real network):

- first call fetches a token, second call reuses it;
- renews when fewer than 60 s remain, using `expires_in` from the response;
- 401 -> exactly one renew + retry; a second 401 is returned, not looped; 403/500 do not renew;
- concurrent calls -> one token request;
- token endpoint failure raises without leaking secret/token; nothing written to stdout;
- health loop authenticates with the same provider;
- `auth_type` absent or `"header"` behaves exactly as before (regression);
- no token/secret in logs or health files.

Frontend: unit tests for `registry.ts` validation and `definition.test.ts` in the existing style.
Run every quality gate listed for the touched components in `AGENTS.md` "Common commands"; do not
report done unless they pass.

## Manual verification (a human will run it; do not put credentials in the repo)

Against Threadline dev: IAM `http://192.168.100.11:7300`, service `http://192.168.100.11:7310`,
audience `THREADLINE`, service account `threadline-ocr-station-80e965a5` (role `OCR_READER`, permission
`sizemark.read`). Its secret is on the host in `~/srt-threadline/ocr-station-credentials.txt` and
must be supplied through the deployment secret binding, never committed, logged or pasted into a
workflow. Expected: `GET /api/v1/machines/01/sizemark-ocr` returns 200 with
`data.text_result`, keeps working for longer than 15 minutes without manual action, and a wrong
secret produces a clear error.

## Do not

- Commit, push, release or deploy; report instead.
- Store tokens on disk, log Authorization headers, or return the client secret to the browser.
- Add dependencies without justification, or swallow exceptions broadly.
- Change `auth_header` semantics, or other tool types.

## Report

Files changed, behaviour added, tests run with results, answers to the four "Trace first"
questions, unresolved risks, and any contract conflict.
