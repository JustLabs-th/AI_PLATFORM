"""Platform users (Manage Member) — mirrors frontend-v2's `lib/usersApi.ts`. `employee_id` and
password are immutable after creation — update_user only changes name/role."""

from __future__ import annotations

from ..app import mcp
from ..client import call


@mcp.tool
def list_users() -> list[dict]:
    """List every platform user account (includes deactivated ones — filter on `is_active` if the
    user only wants active accounts)."""
    return call("GET", "/users", params={"limit": 200, "offset": 0})


@mcp.tool
def create_user(employee_id: str, name: str, password: str, is_system_admin: bool = False) -> dict:
    """Create a new platform user account. `password` must be at least 6 characters. Use a
    dedicated account for automation/service purposes, never a real person's credentials chosen by
    you on their behalf."""
    return call(
        "POST",
        "/users",
        json={"employee_id": employee_id, "name": name, "password": password, "is_system_admin": is_system_admin},
    )


@mcp.tool
def update_user(user_id: str, name: str, is_system_admin: bool) -> dict:
    """Update a user's name and/or admin flag. employee_id and password can't be changed this way —
    see reset_user_password for the password."""
    return call("PUT", f"/users/{user_id}", json={"name": name, "is_system_admin": is_system_admin})


@mcp.tool
def deactivate_user(user_id: str) -> dict:
    """Deactivate a user account (soft delete — they can no longer log in, but the account isn't
    purged). This can lock a real person out immediately; only call it when the user has clearly
    named this exact account to deactivate."""
    result = call("DELETE", f"/users/{user_id}")
    return result if result is not None else {"deactivated": user_id}


@mcp.tool
def reset_user_password(user_id: str, password: str) -> dict:
    """Set a new password for a user account. Must be at least 6 characters."""
    result = call("POST", f"/users/{user_id}/reset-password", json={"password": password})
    return result if result is not None else {"user_id": user_id, "reset": True}
