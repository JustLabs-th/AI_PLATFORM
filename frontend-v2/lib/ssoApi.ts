"use client";
// Typed client for the public SSO endpoints of ai-service (ADR 011). They run before the browser has
// a session, so they do not go through aiFetch (nothing to attach, nothing to refresh) — the same
// reason useLogin calls the login endpoint directly.

import { AI_API_BASE, type AiUser } from "@/lib/aiAuth";

export interface AuthConfig {
  ssoEnabled: boolean;
  /** "all": every account may use a password. "admins": only system admins; everyone else uses SSO. */
  passwordLogin: "all" | "admins";
}

export interface SessionTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
}

// Used when the backend predates the endpoint or is unreachable: the password form must stay usable.
export const DEFAULT_AUTH_CONFIG: AuthConfig = { ssoEnabled: false, passwordLogin: "all" };

/** Which sign-in methods the backend offers. Never throws; unknown or broken answers fall back to the default. */
export async function fetchAuthConfig(signal?: AbortSignal): Promise<AuthConfig> {
  try {
    const res = await fetch(`${AI_API_BASE}/v1/auth/config`, { signal });
    if (!res.ok) return DEFAULT_AUTH_CONFIG;
    const body: unknown = await res.json();
    if (typeof body !== "object" || body === null) return DEFAULT_AUTH_CONFIG;
    const raw = body as Record<string, unknown>;
    return {
      ssoEnabled: raw.sso_enabled === true,
      passwordLogin: raw.password_login === "admins" ? "admins" : "all",
    };
  } catch {
    return DEFAULT_AUTH_CONFIG;
  }
}

/** Trades the one-time ticket for platform tokens. Throws an Error with a user-safe message. */
export async function exchangeSsoTicket(ticket: string): Promise<SessionTokens> {
  const res = await fetch(`${AI_API_BASE}/v1/auth/sso/exchange`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ticket }),
  });
  const body: unknown = await res.json().catch(() => null);
  const tokens = body as Partial<SessionTokens> | null;
  if (!res.ok || !tokens?.access_token || !tokens.refresh_token || typeof tokens.expires_in !== "number") {
    throw new Error("Single sign-on expired before it finished. Please try again.");
  }
  return { access_token: tokens.access_token, refresh_token: tokens.refresh_token, expires_in: tokens.expires_in };
}

/** The login endpoints return tokens only; the profile comes from /v1/auth/me. */
export async function fetchProfile(accessToken: string): Promise<AiUser> {
  const res = await fetch(`${AI_API_BASE}/v1/auth/me`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error("Sign-in worked, but your profile could not be loaded.");
  return (await res.json()) as AiUser;
}
