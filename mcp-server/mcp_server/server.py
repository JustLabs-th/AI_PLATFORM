"""Composition root: import every tools module for its registration side
effects, then run the server. See `app.py` for the shared FastMCP instance
and `tools/*.py` for the tools themselves (grouped by domain, mirroring
`frontend-v2/lib/*Api.ts`'s own module boundaries).

Every tool is a thin pass-through to a real ai-service endpoint the
frontends already use — no new backend surface, no logic duplicated beyond
the request shape itself. The backend remains the sole source of
authorization: this server acts as whatever account it's configured with
(see README.md), nothing more.
"""

from __future__ import annotations

import os

from .app import mcp
from .tools import (  # noqa: F401  (imported for registration side effects)
    dashboards,
    datasets,
    deployments,
    edges,
    events,
    images,
    jobs,
    labels,
    members,
    models,
    packages,
    projects,
    system,
    users,
    workflows,
)

__all__ = ["mcp"]


def main() -> None:
    transport = os.environ.get("MCP_TRANSPORT", "stdio")
    if transport == "stdio":
        mcp.run(transport="stdio")
    else:
        mcp.run(
            transport=transport,
            host=os.environ.get("MCP_HTTP_HOST", "127.0.0.1"),
            port=int(os.environ.get("MCP_HTTP_PORT", "8765")),
        )


if __name__ == "__main__":
    main()
