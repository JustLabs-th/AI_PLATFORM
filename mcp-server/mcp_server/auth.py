"""Session auth for the ai-service backend.

Mirrors frontend-v2's `lib/aiAuth.ts` login+refresh contract exactly (same
endpoints, same token shapes) — this MCP server authenticates as a real
user account, not a new privileged bypass. Whatever that account is allowed
to do on the backend is exactly what these tools can do; there is no
separate authorization surface here. See README.md for how to provision
the account.
"""

from __future__ import annotations

import os
import time

import httpx

AI_API_BASE = os.environ.get("MCP_AI_API_BASE", "https://ai.dxfa.srt/api/ai")
_EMPLOYEE_ID = os.environ.get("MCP_AI_EMPLOYEE_ID", "")
_PASSWORD = os.environ.get("MCP_AI_PASSWORD", "")

# Refresh a little early rather than right at the deadline, same skew
# frontend-v2 uses.
_REFRESH_SKEW_SEC = 30


class AuthError(RuntimeError):
    """Raised when login/refresh fails — a bad account or a revoked session."""


class Session:
    """Holds the current access/refresh token pair and refreshes on demand.

    Single-process, single-flight by construction (FastMCP's stdio/http
    server handles one tool call at a time per session), so this doesn't
    need the concurrent-refresh dedupe `aiAuth.ts` has for multiple browser
    tabs sharing one localStorage session.
    """

    def __init__(self) -> None:
        self._access_token: str | None = None
        self._refresh_token: str | None = None
        self._expires_at: float = 0.0

    def _login(self, client: httpx.Client) -> None:
        if not _EMPLOYEE_ID or not _PASSWORD:
            raise AuthError(
                "MCP_AI_EMPLOYEE_ID / MCP_AI_PASSWORD are not set — see README.md for how to "
                "provision a service account."
            )
        res = client.post(
            f"{AI_API_BASE}/v1/auth/login",
            json={"employee_id": _EMPLOYEE_ID, "password": _PASSWORD},
        )
        body = res.json() if res.content else {}
        if res.status_code != 200 or not body.get("access_token"):
            raise AuthError(body.get("detail") or body.get("title") or f"Login failed ({res.status_code})")
        self._store(body)

    def _refresh(self, client: httpx.Client) -> None:
        if not self._refresh_token:
            self._login(client)
            return
        res = client.post(f"{AI_API_BASE}/v1/auth/refresh", json={"refresh_token": self._refresh_token})
        body = res.json() if res.content else {}
        if res.status_code != 200 or not body.get("access_token"):
            # Refresh token expired/revoked — fall back to a fresh login
            # rather than surfacing a hard error for a routine, recoverable
            # case (the account's refresh token just outlived its TTL).
            self._login(client)
            return
        self._store(body)

    def _store(self, tokens: dict) -> None:
        self._access_token = tokens["access_token"]
        self._refresh_token = tokens["refresh_token"]
        self._expires_at = time.time() + float(tokens["expires_in"])

    def get_token(self, client: httpx.Client) -> str:
        if not self._access_token or time.time() >= self._expires_at - _REFRESH_SKEW_SEC:
            if self._access_token:
                self._refresh(client)
            else:
                self._login(client)
        assert self._access_token is not None
        return self._access_token

    def invalidate(self) -> None:
        """Force the next `get_token` call to refresh — used after a 401 that slipped through the skew check."""
        self._expires_at = 0.0


session = Session()
