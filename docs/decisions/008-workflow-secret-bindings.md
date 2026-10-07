# ADR 008: Workflow secret bindings

- Status: Accepted
- Date: 2026-09-30

## Context

Tool configs let an author write `${KEY}` instead of a credential, and the editor told authors
the value was "resolved securely at deployment runtime on Edge". Nothing resolved it: the Deploy
dialog always sent `secret_bindings: {}`, AI Service stored the column but never used it, and the
Edge had no substitution step. A `${KEY}` therefore reached the Python tools as literal text. The
HTTP tool's new OAuth2 client-credentials mode, added to call Factory IAM-protected APIs, needs a
client secret on the Edge, which forced a decision on where secret values live.

## Decision

A secret value is supplied **per deployment**, never in a Workflow definition.

1. **Authoring.** A tool config references a secret as `${KEY}`, where `KEY` matches
   `[A-Z0-9_]{1,128}`. `oauth_client_secret` must be exactly one reference; draft save and publish
   reject a plaintext value (`validateDraftSecrets`), and publish/validate also require the OAuth
   fields to be complete (`validateHTTPToolConfig`). The pattern is identical in AI Service, the
   Edge Agent, `python_tools`, and `frontend-v2/lib/workflowEditor/secretBindings.ts`.
2. **Deploy.** The `frontend-v2` Deploy dialog asks for one value per key referenced by the selected published
   version. `POST .../workflow-deployments` requires exactly those keys (missing, empty, or
   unreferenced keys are 422) and requires the target Edge to report the heartbeat capability
   `workflow_secret_bindings_v1` when any key is referenced.
3. **At rest.** AI Service seals the values with AES-256-GCM (`pkg/secretbox`) using
   `WORKFLOW_SECRET_KEY` (base64, 32 bytes). The additional authenticated data is the deployment
   identity (project, Edge, workflow version), so a ciphertext copied to another row will not open.
   `secret_bindings` stays `json:"-"` and is selected only by the Edge secrets read. Without the key,
   deployments that reference `${KEY}` are rejected (503) and secret-free deployments are unaffected.
4. **Delivery.** `GET /v1/edge/deployments/{deployment_id}/secrets` (Edge bearer token) returns the
   values only to the Edge that owns a non-removed deployment, with `Cache-Control: no-store`. The
   Edge calls it only when the merged definition references a key, so secret-free Workflows keep
   working against an older AI Service.
5. **On the Edge.** Values go to the Workflow's Python process only, in the `AI_WORKFLOW_SECRETS`
   environment variable (base64 JSON). They are never written into `main.py`/`metadata-main.py`, the
   DeepStream manifest, the native runtime's environment, logs, or the status API.
   `configure_workflow()` substitutes them in memory and removes the variable from `os.environ`.
   A referenced key without a value fails the deployment (`secret_binding_failed`) naming the key.

## Consequences

- Values are write-only from the browser: they are never returned, so every (re)deploy must
  re-enter them. Upgrading a deployment in place keeps its sealed values.
- Rotating `WORKFLOW_SECRET_KEY` makes existing sealed values unreadable; affected deployments must be
  redeployed. There is no key-versioning or re-encryption tool yet.
- Anyone with root or the Edge service user on the device can read a running process's environment.
  This matches how RTSP URLs already reach the native runtime.
- A published Workflow that already contained a literal `${KEY}` now fails to launch on an upgraded
  Edge until it is redeployed with a value. Before, it silently sent the literal text.
- `mcp-server` still sends no secret values, so it cannot deploy Workflows that reference a
  secret. The API rejects those deployments with a message naming the missing keys.
- This is not a secret vault: there is no central secret catalog, sharing across deployments, or
  audit trail of reads (plan.md Phase 10).
