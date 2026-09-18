"""Workflow Events — mirrors frontend-v2's `lib/eventsApi.ts`."""

from __future__ import annotations

from ..app import mcp
from ..client import call


@mcp.tool
def query_events(
    project_key: str,
    event_type: str | None = None,
    camera_key: str | None = None,
    edge_key: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> dict:
    """Query recorded Workflow Events for a project, newest first. Returns {data, total, limit,
    offset}. `payload` on each event is present only if that Event type's persistence_mode is
    full_payload."""
    params: dict = {"limit": limit, "offset": offset}
    if event_type:
        params["event_type"] = event_type
    if camera_key:
        params["camera_key"] = camera_key
    if edge_key:
        params["edge_key"] = edge_key
    return call("GET", f"/projects/{project_key}/events", params=params)


@mcp.tool
def list_event_catalog(project_key: str) -> list[dict]:
    """List the distinct Event types a project has recorded, with counts, first/last-seen times,
    and field schemas."""
    return call("GET", f"/projects/{project_key}/events/catalog")


@mcp.tool
def list_event_evidence(project_key: str, event_id: str) -> list[dict]:
    """List the evidence (snapshot/object_crop/video) attached to one recorded Event, with
    presigned URLs where ready."""
    return call("GET", f"/projects/{project_key}/events/{event_id}/evidence")
