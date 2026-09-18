"""Python Package Registry (admin) — mirrors frontend-v2's `lib/pythonPackagesApi.ts`. Uploading a
wheel file needs a binary payload, not exposed here — use fetch_package_from_pypi instead when the
package is publicly available."""

from __future__ import annotations

from ..app import mcp
from ..client import call


@mcp.tool
def list_python_packages() -> list[dict]:
    """List every package in the admin-curated Python package registry Workflow authors can depend
    on."""
    return call("GET", "/admin/python-packages")


@mcp.tool
def get_package_settings() -> dict:
    """Get the registry-wide settings: max packages per Workflow, and whether unlisted packages are
    allowed at all."""
    return call("GET", "/admin/package-settings")


@mcp.tool
def update_package_settings(max_packages_per_workflow: int, allow_unlisted: bool) -> dict:
    """Update the registry-wide settings. `allow_unlisted: true` lets Workflow authors request
    packages that have not been reviewed by an administrator — a real supply-chain-risk decision,
    only set it when the user has clearly asked for that trade-off."""
    return call(
        "PUT",
        "/admin/package-settings",
        json={"max_packages_per_workflow": max_packages_per_workflow, "allow_unlisted": allow_unlisted},
    )


@mcp.tool
def create_python_package(
    name: str,
    display_name: str = "",
    description: str = "",
    version_constraint: str = "",
    allowed: bool = True,
) -> dict:
    """Add a package to the registry. `name` is the canonical PyPI name (e.g.
    opencv-python-headless). `version_constraint` examples: ==2.4.1, >=2.4,<3, ~=2.4.1."""
    return call(
        "POST",
        "/admin/python-packages",
        json={
            "name": name.lower(),
            "display_name": display_name,
            "description": description,
            "version_constraint": version_constraint,
            "allowed": allowed,
        },
    )


@mcp.tool
def update_python_package(
    name: str,
    display_name: str,
    description: str,
    version_constraint: str,
    allowed: bool,
) -> dict:
    """Update an existing registry package's metadata, version constraint, or allowed flag."""
    return call(
        "PUT",
        f"/admin/python-packages/{name}",
        json={
            "display_name": display_name,
            "description": description,
            "version_constraint": version_constraint,
            "allowed": allowed,
        },
    )


@mcp.tool
def delete_python_package(name: str) -> dict:
    """Remove a package from the registry. Existing published Workflow versions that already
    resolved it are unaffected — this only blocks new dependency resolution."""
    result = call("DELETE", f"/admin/python-packages/{name}")
    return result if result is not None else {"deleted": name}


@mcp.tool
def list_package_files(name: str) -> list[dict]:
    """List the wheel files uploaded for a package. A package with zero files here cannot be
    installed on an Edge with no internet access, regardless of its `allowed` flag."""
    return call("GET", f"/admin/python-packages/{name}/files")


@mcp.tool
def fetch_package_from_pypi(name: str, version: str = "") -> list[dict]:
    """Download the prebuilt wheel file(s) for a registry package straight from PyPI and attach
    them, so it can be installed on an Edge with no public internet access. Leave `version` blank
    for the latest release."""
    body = {"version": version} if version else {}
    return call("POST", f"/admin/python-packages/{name}/fetch", json=body)


@mcp.tool
def delete_package_file(name: str, file_id: str) -> dict:
    """Remove one uploaded wheel file from a package. Edges relying on it for offline installs will
    no longer find it."""
    result = call("DELETE", f"/admin/python-packages/{name}/files/{file_id}")
    return result if result is not None else {"deleted": file_id}
