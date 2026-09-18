"""Model versions — mirrors frontend-v2's `lib/modelsApi.ts` (read only; importing a `.pt` file
needs a binary upload, not exposed here — see README.md's Scope not covered yet)."""

from __future__ import annotations

from ..app import mcp
from ..client import call


@mcp.tool
def list_model_versions(project_key: str) -> list[dict]:
    """List trained/imported model versions in a project (name, task_type, metrics, created_at)."""
    return call("GET", f"/projects/{project_key}/models")
