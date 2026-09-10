"use client";
// Client-side session helper for the new AI Service API (login + Manage
// Member migration). Mirrors app/callback/index.ts's getAuthHeaders()
// division of responsibility — auth/session state lives here, on the
// client; calls the external AI Service directly.

export interface AiUser {
  id: string;
  employee_id: string;
  name: string;
  is_system_admin: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

interface AiTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number; // seconds
}

const REFRESH_SKEW_MS = 30_000; // refresh a little early rather than right at the deadline
export const AI_API_BASE =
  process.env.NEXT_PUBLIC_AI_API_BASE_URL || "https://ai.dxfa.srt/api/ai";

/**
 * Persists a fresh login/refresh result. `userTokenExpires` is computed from
 * THIS device's own Date.now() (not a server-computed absolute timestamp) —
 * same reasoning as the earlier session-expiry clock-skew fix: write and
 * read always use the same clock, so server/client clock drift can't cause
 * a token to look expired the moment it's issued.
 */
export function saveSession(tokens: AiTokens, user: AiUser) {
  localStorage.setItem("userToken", tokens.access_token);
  localStorage.setItem("userRefreshToken", tokens.refresh_token);
  localStorage.setItem("userTokenExpires", (Date.now() + tokens.expires_in * 1000).toString());
  localStorage.setItem("userData", JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem("userToken");
  localStorage.removeItem("userRefreshToken");
  localStorage.removeItem("userTokenExpires");
  localStorage.removeItem("userData");
}

// "loggingOut" tells ProtectedRoute to skip its expired-session check for a
// moment during the click-Logout -> router.push("/") transition, so the
// user doesn't see a flash of the "session expired" dialog on their way
// out. Storing a timestamp (not just "1") makes this self-healing: if the
// flag is ever left behind — logout interrupted, a tab closed mid-navigation,
// any future code path that forgets to clear it — it stops being honored
// after LOGGING_OUT_GRACE_MS instead of permanently disabling expiry
// detection for that browser (which was the actual bug: once set, nothing
// but a *successful* login ever cleared it again, so a later genuinely
// expired session would silently render normal pages forever with no way
// back to the login screen).
const LOGGING_OUT_GRACE_MS = 5000;

export function markLoggingOut() {
  localStorage.setItem("loggingOut", Date.now().toString());
}

export function isLoggingOut(): boolean {
  const raw = localStorage.getItem("loggingOut");
  if (!raw) return false;
  const ts = Number(raw);
  if (!ts || Date.now() - ts > LOGGING_OUT_GRACE_MS) {
    localStorage.removeItem("loggingOut");
    return false;
  }
  return true;
}

export function getStoredUser(): AiUser | null {
  const raw = localStorage.getItem("userData");
  if (!raw) return null;
  try { return JSON.parse(raw) as AiUser; } catch { return null; }
}

// The API rotates refresh tokens on use (old one revoked the instant a new
// one is issued) — so if two callers both fire POST /v1/auth/refresh with
// the same (still-valid-looking) refresh token at once, only the first
// succeeds and the second gets a 401 on an already-revoked token, which
// would wrongly clearSession() and log the user out even though the first
// call actually renewed the session fine. Now that refresh is triggered
// proactively from more than one place (ProtectedRoute's and Slidebar's
// polling, plus any in-flight aiFetch calls), that race is a real
// possibility near the expiry boundary — dedupe concurrent attempts behind
// one shared in-flight promise so every caller around the same moment
// awaits the SAME network call instead of each firing their own.
let refreshPromise: Promise<string | null> | null = null;

async function refreshTokens(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  const startingRefreshToken = localStorage.getItem("userRefreshToken");
  if (!startingRefreshToken) return null;

  refreshPromise = (async () => {
    const performRefresh = async (): Promise<string | null> => {
      // A different browser tab may have rotated the shared localStorage
      // token while this tab was waiting for the Web Lock. Reuse its fresh
      // access token instead of submitting the now-revoked old refresh token.
      const latestRefreshToken = localStorage.getItem("userRefreshToken");
      if (latestRefreshToken && latestRefreshToken !== startingRefreshToken) {
        return localStorage.getItem("userToken");
      }

      try {
        const res = await fetch(`${AI_API_BASE}/v1/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refresh_token: startingRefreshToken }),
        });
        if (!res.ok) { clearSession(); return null; }
        const tokens = (await res.json()) as AiTokens | null;
        if (!tokens?.access_token || !tokens.refresh_token || !Number(tokens.expires_in)) {
          clearSession();
          return null;
        }
        localStorage.setItem("userToken", tokens.access_token);
        localStorage.setItem("userRefreshToken", tokens.refresh_token);
        localStorage.setItem("userTokenExpires", (Date.now() + Number(tokens.expires_in) * 1000).toString());
        return tokens.access_token;
      } catch (error) {
        console.error("Token refresh failed:", error);
        return null;
      }
    };

    if (typeof navigator !== "undefined" && navigator.locks) {
      return navigator.locks.request("tianyan-token-refresh", performRefresh);
    }
    return performRefresh();
  })();
  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

/**
 * Returns a valid access token, refreshing first if it's expired/near-expiry.
 * This is what actually keeps a session alive across long idle stretches —
 * call it periodically (not just reactively from a failed API call) so the
 * session rides on the refresh token's (long) lifetime instead of silently
 * dying the moment the short-lived access token's own clock runs out.
 */
export async function getAccessToken(): Promise<string | null> {
  const token = localStorage.getItem("userToken");
  const expiresStr = localStorage.getItem("userTokenExpires");
  if (!token || !expiresStr) return null;
  if (Date.now() >= Number(expiresStr) - REFRESH_SKEW_MS) {
    return refreshTokens();
  }
  return token;
}

export async function getStreamTicket(path: string): Promise<string | null> {
	const response = await aiFetch("/auth/stream-ticket", {
		method: "POST",
		body: { path },
	});
	if (!response.ok) return null;
	const body = (await response.json()) as { ticket?: string };
	return body.ticket || null;
}

// Counts consecutive "refreshed successfully, but the retried request was
// STILL 401'd" events across all aiFetch() calls app-wide. A single one of
// these can be a one-off blip (e.g. a just-issued token not yet fully
// propagated upstream, or a transient gateway hiccup) rather than proof the
// session is truly dead — clearing the session on the very first one risks
// logging a user out of a perfectly good, freshly-issued session over a
// single flaky response. Only treat it as fatal once it happens repeatedly
// with no successful call in between; any ok response resets the counter.
let consecutiveDeadTokenFailures = 0;
const MAX_CONSECUTIVE_DEAD_TOKEN_FAILURES = 3;

/**
 * Calls the external AI Service with a Bearer token attached, refreshing
 * once and retrying on a 401 (covers a token that
 * expired in the gap between the pre-check above and the actual call).
 */
export async function aiFetch(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<Response> {
  // FormData bodies (image/model file uploads) must be passed through as-is
  // — no JSON.stringify, and no manual Content-Type header, since fetch
  // needs to generate the multipart boundary itself from the FormData.
  // Setting Content-Type by hand here would send a boundary-less/wrong
  // header and the upstream API would fail to parse the body.
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
  // The old Next.js proxy exposed image operations beneath a project for UI
  // consistency, while the external service owns them directly beneath the
  // dataset. Preserve the existing component-facing path and translate it
  // here now that the browser calls the external backend directly.
  const upstreamPath = path.replace(
    /^\/projects\/[^/]+\/datasets\/([^/]+)\/images(?=\/|\?|$)/,
    "/datasets/$1/images"
  );
  const doFetch = async (token: string | null) => {
    const response = await fetch(`${AI_API_BASE}/v1${upstreamPath}`, {
      method: init.method ?? "GET",
      headers: {
        ...(isFormData ? {} : { "Content-Type": "application/json" }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: isFormData ? (init.body as FormData) : (init.body !== undefined ? JSON.stringify(init.body) : undefined),
      signal: init.signal,
    });

    // Some upstream errors (notably a router-level 404) are plain text.
    // Most callers consume error bodies with response.json(), so normalize
    // only non-JSON failures while leaving successful binary responses intact.
    if (!response.ok) {
      const text = await response.clone().text();
      if (text) {
        try {
          JSON.parse(text);
        } catch {
          return new Response(
            JSON.stringify({ detail: text.trim() || response.statusText, status: response.status }),
            {
              status: response.status,
              statusText: response.statusText,
              headers: { "Content-Type": "application/json" },
            }
          );
        }
      }
    }

    return response;
  };

  let token = await getAccessToken();
  let res = await doFetch(token);
  if (res.status === 401) {
    token = await refreshTokens();
    res = await doFetch(token);
    if (res.status === 401) {
      // A refresh that "succeeds" (returns a token) but whose token is
      // immediately rejected too usually means multiple tabs are racing to
      // refresh the same rotating refresh token (one tab's rotation
      // invalidates every other tab's copy) — but a single occurrence can
      // also just be a transient blip (e.g. a just-issued token not yet
      // propagated upstream). Only clear the session once this has
      // happened several times in a row with no successful call in
      // between; a lone blip should self-heal on the next poll/request
      // instead of logging out a session that's actually fine.
      consecutiveDeadTokenFailures += 1;
      if (consecutiveDeadTokenFailures >= MAX_CONSECUTIVE_DEAD_TOKEN_FAILURES) {
        clearSession();
        consecutiveDeadTokenFailures = 0;
      }
    } else {
      consecutiveDeadTokenFailures = 0;
    }
  } else {
    consecutiveDeadTokenFailures = 0;
  }
  return res;
}
