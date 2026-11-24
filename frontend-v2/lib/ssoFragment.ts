// Pure helpers for the SSO redirect (ADR 011). No imports on purpose: the browser lands back on the
// login page with `#sso_ticket=<one-time ticket>` or `#sso_error=<code>`, and this is the only place
// that interprets that untrusted fragment.

export type SsoErrorCode =
  | "denied"
  | "failed"
  | "not_authorized"
  | "not_registered"
  | "conflict"
  | "inactive";

export type SsoCallback = { kind: "ticket"; ticket: string } | { kind: "error"; code: SsoErrorCode };

const ERROR_MESSAGES: Record<SsoErrorCode, string> = {
  denied: "Single sign-on was cancelled.",
  failed: "Single sign-on could not be completed. Please try again.",
  not_authorized: "Your account is not allowed to use this platform. Ask your administrator for access.",
  not_registered: "No platform account matches your employee ID. Ask your administrator to create one.",
  conflict: "This single sign-on identity is already linked to a different account. Contact your administrator.",
  inactive: "This account is inactive. Contact your administrator.",
};

// Tickets are 32 random bytes, base64url-encoded (43 characters); accept nothing odd.
const TICKET_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

function isErrorCode(value: string): value is SsoErrorCode {
  return Object.prototype.hasOwnProperty.call(ERROR_MESSAGES, value);
}

/** Reads `location.hash`. Anything unrecognised is ignored (null), never trusted. */
export function parseSsoFragment(hash: string): SsoCallback | null {
  const params = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const ticket = params.get("sso_ticket");
  if (ticket !== null) {
    return TICKET_PATTERN.test(ticket) ? { kind: "ticket", ticket } : { kind: "error", code: "failed" };
  }
  const code = params.get("sso_error");
  if (code !== null) {
    return { kind: "error", code: isErrorCode(code) ? code : "failed" };
  }
  return null;
}

export function ssoErrorMessage(code: SsoErrorCode): string {
  return ERROR_MESSAGES[code];
}

/** The backend start URL; `origin` is where the browser returns to and must be allow-listed server-side. */
export function ssoStartUrl(apiBase: string, origin: string): string {
  return `${apiBase}/v1/auth/sso/start?return_to=${encodeURIComponent(`${origin}/`)}`;
}
