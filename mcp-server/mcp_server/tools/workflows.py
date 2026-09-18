"""Workflows — mirrors frontend-v2's `lib/workflowApi.ts`. A draft is editable; a published version
is immutable. `save_workflow_draft` takes `updated_at` as an optimistic lock — pass back whatever
`get_workflow` last returned, or omit it only for a brand-new/never-fetched workflow."""

from __future__ import annotations

from ..app import mcp
from ..client import call


@mcp.tool
def list_workflow_tools() -> list[dict]:
    """List the static tool registry (Camera, Model, Event, ...) available to build a Workflow
    from — each entry's `config_schema` describes what that tool's node config accepts."""
    return call("GET", "/workflow-tools")


@mcp.tool
def list_workflows(project_key: str) -> list[dict]:
    """List the Workflows ("Automations") in a project."""
    return call("GET", f"/projects/{project_key}/workflows")


@mcp.tool
def create_workflow(project_key: str, name: str, description: str = "") -> dict:
    """Create a new Workflow. `workflow_key` is derived from `name` by the backend."""
    return call("POST", f"/projects/{project_key}/workflows", json={"name": name, "description": description})


@mcp.tool
def get_workflow(project_key: str, workflow_key: str) -> dict:
    """Get a Workflow and its current draft (`draft_json`) and optimistic-lock `updated_at`."""
    return call("GET", f"/projects/{project_key}/workflows/{workflow_key}")


@mcp.tool
def save_workflow_draft(project_key: str, workflow_key: str, draft_json: dict, updated_at: str | None = None) -> dict:
    """Overwrite a Workflow's draft definition. `draft_json` is the full definition object (nodes,
    edges, runtime, code_blocks — see get_workflow's current draft for the shape before editing
    it). Pass `updated_at` from the last get_workflow/save_workflow_draft call as an optimistic
    lock; a stale value fails with a 409-style error asking you to reload first."""
    body: dict = {"draft_json": draft_json}
    if updated_at is not None:
        body["updated_at"] = updated_at
    return call("PUT", f"/projects/{project_key}/workflows/{workflow_key}/draft", json=body)


@mcp.tool
def publish_workflow_version(
    project_key: str, workflow_key: str, definition_json: dict, change_note: str = ""
) -> dict:
    """Freeze the given definition as a new immutable Workflow version, deployable to an Edge
    afterwards. Published versions can never be edited — only re-published as a new version
    number."""
    body: dict = {"definition_json": definition_json}
    if change_note:
        body["change_note"] = change_note
    return call("POST", f"/projects/{project_key}/workflows/{workflow_key}/versions", json=body)


@mcp.tool
def list_workflow_versions(project_key: str, workflow_key: str) -> list[dict]:
    """List a Workflow's published, immutable versions."""
    return call("GET", f"/projects/{project_key}/workflows/{workflow_key}/versions")


@mcp.tool
def generate_workflow_code(project_key: str, workflow_key: str, extra_logic: str, zones: list[dict] | None = None) -> dict:
    """Ask the backend's internal LLM to write the Workflow's `main(event)` Python business logic
    from a plain-language description. Output is validated server-side; on any failure the backend
    falls back to a deterministic template rather than returning broken code."""
    return call(
        "POST",
        f"/projects/{project_key}/workflows/{workflow_key}/quick-setup/generate-code",
        json={"extra_logic": extra_logic, "zones": zones or []},
    )
