# AI Platform MCP Server

Exposes TIANYAN's `ai-service` backend to MCP clients (Claude Code, Claude Desktop, or any other
MCP-compatible LLM client) as tools spanning the whole platform: projects, datasets, labels,
images/annotations, model versions, training/prediction jobs, Workflows (draft/publish/deploy),
Edges (project view + admin registry), Workflow Events, dashboards, project members, platform
users, the Python package registry, and workers.

Every tool is a thin pass-through to a real `ai-service` endpoint the frontends already use — no
new backend surface, no new authorization model. This server authenticates as a normal user account
and can do exactly what that account is allowed to do on the backend, nothing more. See
**Authentication** below before deciding what account to give it.

## Authentication

The server logs in with `POST /v1/auth/login` (the same endpoint every frontend uses) using
`MCP_AI_EMPLOYEE_ID` / `MCP_AI_PASSWORD`, then keeps the session alive with the standard
access/refresh token rotation.

**Use a dedicated service account, not a real person's login.** `trigger_training` launches real
GPU work, `deactivate_user`/`delete_project`/`delete_registry_edge` etc. are real, irreversible
mutations, and whoever's account this is, that's whose name shows up as `created_by`/actor on
everything it does. Ask an admin to provision one via Manage Member with only the project access
this integration actually needs — it does not need to be a system admin unless it needs the admin
tools below (Edge Registry, platform Users, Python Package Registry, Workers).

## Setup

```bash
cd mcp-server
pip install -e .
```

## Configuration

| Env var | Default | Notes |
|---|---|---|
| `MCP_AI_API_BASE` | `https://ai.dxfa.srt/api/ai` | Same gateway the frontends use — do not point this at a bare backend IP. |
| `MCP_AI_EMPLOYEE_ID` | — | Required. The service account's employee ID. |
| `MCP_AI_PASSWORD` | — | Required. The service account's password. |
| `MCP_TRANSPORT` | `stdio` | `stdio` for a locally-spawned client (Claude Code/Desktop); `streamable-http` (or `sse`) to run as a standalone server other clients connect to over the network. |
| `MCP_HTTP_HOST` | `127.0.0.1` | Only used when `MCP_TRANSPORT` isn't `stdio`. |
| `MCP_HTTP_PORT` | `8765` | Only used when `MCP_TRANSPORT` isn't `stdio`. |

## Running

Local (stdio), spawned by the client itself — add to Claude Code's `.mcp.json` or Claude Desktop's
config:

```json
{
  "mcpServers": {
    "ai-platform": {
      "command": "python",
      "args": ["-m", "mcp_server.server"],
      "cwd": "E:/Projects/AI_PLATFORM/mcp-server",
      "env": {
        "MCP_AI_EMPLOYEE_ID": "...",
        "MCP_AI_PASSWORD": "..."
      }
    }
  }
}
```

Standalone (HTTP), so more than one client/machine can connect to the same server:

```bash
MCP_TRANSPORT=streamable-http MCP_HTTP_HOST=0.0.0.0 MCP_HTTP_PORT=8765 \
MCP_AI_EMPLOYEE_ID=... MCP_AI_PASSWORD=... \
python -m mcp_server.server
```

Then point a client at `http://<host>:8765/mcp`.

## Tools (65)

Grouped by module under `mcp_server/tools/`, mirroring `frontend-v2/lib/*Api.ts`'s own domain
boundaries. This table must always list every tool that exists — add tools deliberately, one at a
time, matching a real need, and update this table in the same change.

### Projects (`tools/projects.py`)
`list_projects`, `get_project`, `create_project`, `delete_project` (cascades to everything under it — irreversible)

### Datasets (`tools/datasets.py`)
`list_datasets`, `create_dataset`, `delete_dataset` (cascades to every image/annotation)

### Labels (`tools/labels.py`)
`list_labels`, `create_label`, `update_label`, `delete_label` (does not reassign existing annotations)

### Images & annotations (`tools/images.py`)
`list_images`, `delete_image`, `get_image_annotations`, `save_image_annotations` (**full replace**, not an append — always pass the complete current list)

### Model versions (`tools/models.py`)
`list_model_versions` (read only — importing a `.pt` file needs a binary upload, not exposed)

### Jobs (`tools/jobs.py`)
`list_jobs`, `get_job`, `trigger_training` (launches real GPU work), `trigger_autolabel` (re-running on the same dataset currently stacks duplicate boxes — known defect, `plan.md` BUG-08)

### Workflows (`tools/workflows.py`)
`list_workflow_tools`, `list_workflows`, `create_workflow`, `get_workflow`, `save_workflow_draft` (optimistic-locked on `updated_at`), `publish_workflow_version` (immutable once published), `list_workflow_versions`, `generate_workflow_code`

### Deployments (`tools/deployments.py`)
`list_deployments`, `create_deployment` (launches a real install on an Edge), `stop_deployment`

### Edges (`tools/edges.py`)
Project view (read only): `list_project_edges`, `get_project_edge`
Admin registry: `list_registry_edges`, `register_edge` (returns a one-time bearer token), `assign_edge`, `unassign_edge`, `set_edge_access`, `rotate_edge_token` (one-time token), `delete_registry_edge`

### Workflow Events (`tools/events.py`)
`query_events`, `list_event_catalog`, `list_event_evidence`

### Dashboards (`tools/dashboards.py`)
`list_dashboards`, `query_event_analytics`

### Project members (`tools/members.py`)
`list_project_members`, `add_project_member` (by employee_id), `update_project_member_role`, `remove_project_member`

### Platform users — Manage Member (`tools/users.py`)
`list_users`, `create_user`, `update_user`, `deactivate_user` (can lock a real person out — only on an exact, named account), `reset_user_password`

### Python Package Registry — admin (`tools/packages.py`)
`list_python_packages`, `get_package_settings`, `update_package_settings` (`allow_unlisted` is a real supply-chain-risk toggle), `create_python_package`, `update_python_package`, `delete_python_package`, `list_package_files`, `fetch_package_from_pypi`, `delete_package_file`

### System (`tools/system.py`)
`list_workers`, `get_device_info`

## Scope not covered yet

Binary payloads an MCP tool call can't carry naturally: uploading a dataset image, uploading a
model `.pt` file, uploading a package wheel file, and reading raw image bytes. Everything else the
real platform exposes through `ai-service`'s REST API is covered above.
