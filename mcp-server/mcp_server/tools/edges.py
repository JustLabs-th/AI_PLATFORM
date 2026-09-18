"""Edges — project-scoped read view (`lib/projectEdgesApi.ts`) plus the cross-project admin
registry (`lib/edgeRegistryApi.ts`). Registering/rotating/deleting an Edge only ever happens
through the admin registry tools, never the project-scoped ones — those are read-only monitoring,
matching frontend-v2's own split."""

from __future__ import annotations

from typing import Literal

from ..app import mcp
from ..client import call

DeviceType = Literal["computer_runtime", "mobile"]


@mcp.tool
def list_project_edges(project_key: str) -> list[dict]:
    """List the Edges assigned to a project (no camera detail — use get_project_edge for that)."""
    return call("GET", f"/projects/{project_key}/edges")


@mcp.tool
def get_project_edge(project_key: str, edge_key: str) -> dict:
    """Get one Edge's detail within a project, including its cameras (camera_key/enabled/status)."""
    return call("GET", f"/projects/{project_key}/edges/{edge_key}")


@mcp.tool
def list_registry_edges() -> list[dict]:
    """List every Edge in the platform-wide registry, across all projects and unassigned ones."""
    return call("GET", "/admin/edges", params={"limit": 500})


@mcp.tool
def register_edge(
    name: str,
    edge_key: str,
    edge_model: str,
    serial_number: str,
    device_type: DeviceType = "computer_runtime",
    project_key: str | None = None,
) -> dict:
    """Register new Edge hardware in the central registry. Returns a ONE-TIME bearer token for the
    Edge Agent to authenticate with — the backend never returns it again after this response, so
    surface it to the user in full; if they lose it, `rotate_edge_token` is the only recovery."""
    body: dict = {
        "name": name,
        "edge_key": edge_key,
        "edge_model": edge_model,
        "serial_number": serial_number,
        "device_type": device_type,
    }
    if project_key:
        body["project_key"] = project_key
    return call("POST", "/admin/edges", json=body)


@mcp.tool
def assign_edge(edge_key: str, project_key: str) -> dict:
    """Assign an Edge to a project. An Edge can only be assigned to one project at a time."""
    result = call("PUT", f"/admin/edges/{edge_key}/assignment", json={"project_key": project_key})
    return result if result is not None else {"assigned": edge_key, "project_key": project_key}


@mcp.tool
def unassign_edge(edge_key: str) -> dict:
    """Unassign an Edge from its current project, making it available for reassignment. Stop every
    active deployment on it first."""
    result = call("DELETE", f"/admin/edges/{edge_key}/assignment")
    return result if result is not None else {"unassigned": edge_key}


@mcp.tool
def set_edge_access(edge_key: str, active: bool) -> dict:
    """Enable or disable an Edge's API access — a disabled Edge's Agent can no longer reach the
    backend at all (heartbeats, Event delivery, deployment polling all stop)."""
    result = call(
        "PATCH", f"/admin/edges/{edge_key}/access", json={"access_status": "active" if active else "disabled"}
    )
    return result if result is not None else {"edge_key": edge_key, "access_status": "active" if active else "disabled"}


@mcp.tool
def rotate_edge_token(edge_key: str) -> dict:
    """Issue a new bearer token for an Edge, immediately invalidating the previous one. Returns the
    new ONE-TIME token — surface it to the user in full, it cannot be displayed again."""
    return call("POST", f"/admin/edges/{edge_key}/rotate-token")


@mcp.tool
def delete_registry_edge(edge_key: str) -> dict:
    """Permanently remove an Edge from the registry. This cannot be undone; only call it when the
    user has clearly asked to delete this exact Edge."""
    result = call("DELETE", f"/admin/edges/{edge_key}")
    return result if result is not None else {"deleted": edge_key}
