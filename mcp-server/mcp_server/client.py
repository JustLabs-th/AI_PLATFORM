"""Thin HTTP client for the ai-service REST API.

One shared `httpx.Client`, Bearer-authenticated via `auth.session`, with a
single retry-after-refresh on 401 — the same shape as frontend-v2's
`aiFetch`, minus the multi-tab concurrency concerns that don't apply to a
single MCP server process.
"""

from __future__ import annotations

from typing import Any

import httpx

from .auth import AI_API_BASE, AuthError, session

_client = httpx.Client(timeout=30.0)


class ApiError(RuntimeError):
    """A non-2xx response from ai-service, with the backend's own error message when available."""


def _error_message(res: httpx.Response, fallback: str) -> str:
    try:
        body = res.json()
    except ValueError:
        return res.text.strip() or fallback
    return body.get("detail") or body.get("title") or body.get("error") or fallback


def request(method: str, path: str, *, json: Any = None, params: dict | None = None) -> Any:
    """Calls `{AI_API_BASE}/v1{path}`, unwraps the `{"data": ...}` envelope, retries once on 401."""
    url = f"{AI_API_BASE}/v1{path}"

    def _do(token: str) -> httpx.Response:
        return _client.request(
            method,
            url,
            json=json,
            params=params,
            headers={"Authorization": f"Bearer {token}"},
        )

    token = session.get_token(_client)
    res = _do(token)
    if res.status_code == 401:
        session.invalidate()
        token = session.get_token(_client)
        res = _do(token)

    if res.status_code == 204:
        return None
    if not res.is_success:
        raise ApiError(f"{method} {path} failed ({res.status_code}): {_error_message(res, 'Request failed')}")

    if not res.content:
        return None
    body = res.json()
    # Workspace-wide envelope: `{"data": ...}` for single resources, plus
    # `total`/`limit`/`offset` alongside `data` for paginated lists — return
    # the whole body in that case so callers can see the pagination fields.
    if isinstance(body, dict) and "data" in body and len(body) > 1:
        return body
    if isinstance(body, dict) and "data" in body:
        return body["data"]
    return body


def call(method: str, path: str, *, json: Any = None, params: dict | None = None) -> Any:
    """Same as `request`, but returns `{"error": "..."}` instead of raising — every tool function
    uses this so a backend error reads as a normal tool result to the model, not an unhandled
    traceback (FastMCP would turn either into an error result anyway, but a plain message is
    clearer than a stack trace)."""
    try:
        return request(method, path, json=json, params=params)
    except (ApiError, AuthError) as err:
        return {"error": str(err)}


__all__ = ["request", "call", "ApiError", "AuthError"]
