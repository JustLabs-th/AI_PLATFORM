"""Datasets — mirrors frontend-v2's `lib/datasetsApi.ts`."""

from __future__ import annotations

from ..app import mcp
from ..client import call


@mcp.tool
def list_datasets(project_key: str) -> list[dict]:
    """List the datasets in a project."""
    return call("GET", f"/projects/{project_key}/datasets")


@mcp.tool
def create_dataset(project_key: str, name: str, description: str = "") -> dict:
    """Create an empty dataset in a project. Images are added separately (not exposed here — see
    Scope not covered yet in README.md)."""
    return call("POST", f"/projects/{project_key}/datasets", json={"name": name, "description": description})


@mcp.tool
def delete_dataset(project_key: str, dataset_id: str) -> dict:
    """Delete a dataset and every image/annotation in it. This cannot be undone."""
    result = call("DELETE", f"/projects/{project_key}/datasets/{dataset_id}")
    return result if result is not None else {"deleted": dataset_id}
