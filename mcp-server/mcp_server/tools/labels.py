"""Labels — mirrors frontend-v2's `lib/labelsApi.ts`. Project-scoped, not dataset-scoped (shared
across every dataset in the project); list order is the model's class-index mapping."""

from __future__ import annotations

from ..app import mcp
from ..client import call


@mcp.tool
def list_labels(project_key: str) -> list[dict]:
    """List a project's labels, in class-index order — do not treat the order as arbitrary."""
    return call("GET", f"/projects/{project_key}/labels")


@mcp.tool
def create_label(project_key: str, name: str, color: str) -> dict:
    """Create a label. `color` is a hex string like `#7692ff`."""
    return call("POST", f"/projects/{project_key}/labels", json={"name": name, "color": color})


@mcp.tool
def update_label(project_key: str, label_id: str, name: str, color: str) -> dict:
    """Rename a label or change its color."""
    return call("PATCH", f"/projects/{project_key}/labels/{label_id}", json={"name": name, "color": color})


@mcp.tool
def delete_label(project_key: str, label_id: str) -> dict:
    """Delete a label. Does NOT clean up or reassign existing annotations that used it — say so if
    the user seems to expect that."""
    result = call("DELETE", f"/projects/{project_key}/labels/{label_id}")
    return result if result is not None else {"deleted": label_id}
