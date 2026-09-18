"""Platform-wide system status — workers and GPU device info."""

from __future__ import annotations

from ..app import mcp
from ..client import call


@mcp.tool
def list_workers() -> list[dict]:
    """List every GPU training/prediction worker connected to the platform, with status and last
    heartbeat. A worker with no heartbeat in the last ~90s should be considered offline even if its
    last known status wasn't."""
    return call("GET", "/workers")


@mcp.tool
def get_device_info() -> dict | None:
    """Get the primary registered worker's GPU device info (device type, GPU name, CUDA
    availability). Returns None if no worker has ever reported in."""
    result = call("GET", "/system/device-info")
    if isinstance(result, dict) and "error" in result:
        return result
    return (result or [None])[0] if isinstance(result, list) else result
