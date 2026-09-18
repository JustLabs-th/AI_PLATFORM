"""Projects — mirrors frontend-v2's `lib/projectsApi.ts`."""

from __future__ import annotations

from typing import Literal

from ..app import mcp
from ..client import call

TaskType = Literal["object_detection", "classification", "segmentation", "pose", "obb"]


@mcp.tool
def list_projects() -> list[dict]:
    """List every project in the platform (id, project_key, name, status, task_type, department)."""
    return call("GET", "/projects", params={"limit": 100, "offset": 0})


@mcp.tool
def get_project(project_key: str) -> dict:
    """Get one project's detail by its project_key."""
    return call("GET", f"/projects/{project_key}")


@mcp.tool
def create_project(name: str, description: str, task_type: TaskType) -> dict:
    """Create a project. `project_key` is derived from `name` by the backend. Starts in `pending`
    status until an admin approves it."""
    return call("POST", "/projects", json={"name": name, "description": description, "task_type": task_type})


@mcp.tool
def delete_project(project_key: str) -> dict:
    """Delete a project and cascade-delete everything under it — datasets, jobs, models, Workflows.
    This cannot be undone; only call it when the user has clearly asked to delete this exact
    project."""
    result = call("DELETE", f"/projects/{project_key}")
    return result if result is not None else {"deleted": project_key}
