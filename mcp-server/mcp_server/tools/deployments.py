"""Workflow deployments — mirrors frontend-v2's `lib/workflowApi.ts` (create) and
`lib/deploymentsApi.ts` (list/stop)."""

from __future__ import annotations

from ..app import mcp
from ..client import call


@mcp.tool
def list_deployments(project_key: str) -> list[dict]:
    """List every Workflow deployment in a project, across all Workflows and Edges."""
    return call("GET", f"/projects/{project_key}/workflow-deployments")


@mcp.tool
def create_deployment(
    project_key: str,
    workflow_version_id: str,
    edge_id: str,
    parameter_values: dict[str, str] | None = None,
) -> dict:
    """Deploy a published Workflow version to an Edge. This launches a real install on that
    device — only call it when the user has clearly asked to deploy. `parameter_values` binds each
    edge_camera-mode Camera node to a real camera, keyed
    `"<nodeKey>.camera_key": "<edge's camera key>"` — get the node keys from the version's
    definition_json and the Edge's cameras from its project-edges detail."""
    return call(
        "POST",
        f"/projects/{project_key}/workflow-deployments",
        json={
            "workflow_version_id": workflow_version_id,
            "edge_id": edge_id,
            "parameter_values": parameter_values or {},
            "secret_bindings": {},
        },
    )


@mcp.tool
def stop_deployment(project_key: str, deployment_id: str) -> dict:
    """Stop a running deployment on its Edge. Stop every active deployment on an Edge before
    reassigning it to a different project."""
    result = call("POST", f"/projects/{project_key}/workflow-deployments/{deployment_id}/stop")
    return result if result is not None else {"stopped": deployment_id}
