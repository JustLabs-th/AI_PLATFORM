"""The shared FastMCP instance. Lives in its own module (not `server.py`) so
`mcp_server/tools/*.py` can `from ..app import mcp` without a circular
import back through `server.py`, which itself imports the `tools` package
for its registration side effects.
"""

from __future__ import annotations

from fastmcp import FastMCP

mcp = FastMCP(
    name="ai-platform",
    instructions=(
        "Tools for the TIANYAN Industrial Vision & Edge AI Platform's ai-service backend: "
        "projects, datasets, labels, images/annotations, model versions, training/prediction jobs, "
        "Workflows (draft/publish/deploy), Edges (project view + admin registry), Workflow Events, "
        "dashboards, project members, platform users, the Python package registry, and workers. "
        "Every tool acts as whatever account this server is configured with — it has exactly that "
        "account's permissions on the real backend, no more."
    ),
)
