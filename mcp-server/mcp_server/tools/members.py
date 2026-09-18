"""Project members — mirrors frontend-v2's `lib/projectMembersApi.ts`. Adds are by employee_id
(the person must already have an active platform account — see users.py to create one); role
changes and removals are keyed by user_id, from list_project_members."""

from __future__ import annotations

from typing import Literal

from ..app import mcp
from ..client import call

Role = Literal["owner", "member"]


@mcp.tool
def list_project_members(project_key: str) -> list[dict]:
    """List a project's members (user_id, employee_id, user_name, role)."""
    return call("GET", f"/projects/{project_key}/members")


@mcp.tool
def add_project_member(project_key: str, employee_id: str, role: Role = "member") -> dict:
    """Add an existing platform user to a project by their employee_id."""
    result = call("POST", f"/projects/{project_key}/members", json={"employee_id": employee_id, "role": role})
    return result if result is not None else {"employee_id": employee_id, "role": role}


@mcp.tool
def update_project_member_role(project_key: str, user_id: str, role: Role) -> dict:
    """Change a project member's role."""
    result = call("PATCH", f"/projects/{project_key}/members/{user_id}", json={"role": role})
    return result if result is not None else {"user_id": user_id, "role": role}


@mcp.tool
def remove_project_member(project_key: str, user_id: str) -> dict:
    """Remove a member from a project. Does not deactivate their platform account — see
    deactivate_user for that."""
    result = call("DELETE", f"/projects/{project_key}/members/{user_id}")
    return result if result is not None else {"removed": user_id}
