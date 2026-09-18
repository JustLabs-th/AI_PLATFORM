"""Dashboards & Event analytics — mirrors frontend-v2's `lib/dashboardsApi.ts`."""

from __future__ import annotations

from typing import Literal

from ..app import mcp
from ..client import call

Measure = Literal["count", "sum", "avg", "min", "max", "distinct_count"]


@mcp.tool
def list_dashboards(project_key: str) -> list[dict]:
    """List a project's saved dashboards (each a named set of widgets over Event analytics)."""
    return call("GET", f"/projects/{project_key}/dashboards")


@mcp.tool
def query_event_analytics(
    project_key: str,
    start: str,
    end: str,
    measure: Measure,
    event_type: str | None = None,
    schema_version: int | None = None,
    measure_field: str | None = None,
    dimension: str | None = None,
    time_bucket: Literal["hour", "day", "week", "month"] | None = None,
    limit: int = 100,
) -> list[dict]:
    """Aggregate recorded Workflow Events over a time range — e.g. count Events per hour, or
    average a numeric payload field grouped by a dimension. `start`/`end` are ISO 8601 timestamps.
    Returns a list of {key, value} points."""
    body: dict = {"start": start, "end": end, "measure": measure, "limit": limit}
    if event_type:
        body["event_type"] = event_type
    if schema_version is not None:
        body["schema_version"] = schema_version
    if measure_field:
        body["measure_field"] = measure_field
    if dimension:
        body["dimension"] = dimension
    if time_bucket:
        body["time_bucket"] = time_bucket
    result = call("POST", f"/projects/{project_key}/events/analytics", json=body)
    if isinstance(result, dict) and "error" in result:
        return result
    return result.get("points", []) if isinstance(result, dict) else result
