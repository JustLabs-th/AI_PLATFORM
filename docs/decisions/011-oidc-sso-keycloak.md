# ADR 011: OIDC single sign-on through Keycloak, platform-issued sessions

Status: Accepted for implementation, 2026-11-18. Nothing is deployed; see `plan.md` Phase 1.1.

Users may sign in through the company Keycloak (realm `srt`) instead of a platform password.
`ai-service` is the OIDC client (Authorization Code + PKCE, confidential client `ai-platform`).
The browser never receives the client secret or any Keycloak token. After a verified login
`ai-service` issues its own access and refresh tokens through the same path as a password login,
so middleware, project authorization, `IsAdmin`, Edge tokens and the Worker `SERVICE_TOKEN` are
unchanged. This keeps ADR 002: Keycloak is an identity source, not a new authorization surface.

Access gate: the verified Keycloak access token must carry the realm role `tianyan`
(`OIDC_REQUIRED_ROLE`; an empty value is refused, there is no "gate off" setting). The role grants
no platform permission. It is checked on every SSO login. Keycloak puts `realm_access.roles` in the
access token, not the ID token.

Identity binding: the Keycloak identity matches `users.employee_id` through an ordered claim list
(`OIDC_USER_CLAIMS`). On the first match the Keycloak `sub` is stored in `users.sso_subject`
(nullable, unique, set once). Later logins match on `sub`; a stored `sub` is never overwritten, so a
changed or reassigned `employee_id` cannot move an account to another person.

No auto-provisioning by default: a Keycloak user without an active platform user is refused. Admin status and
project membership stay in the platform and are never derived from IdP claims.

Amendment 2026-12-01: `OIDC_AUTO_PROVISION=true` (default false) creates the platform user on the first SSO login
of someone who passed the role gate and carries a usable employee claim. The user is never an admin, has no
project membership, a random unknown password (SSO only until an admin resets it) and the `sub` bound at
creation. An employee number that already exists as an inactive user is never reused (outcome `conflict`). The
role `tianyan` therefore becomes the only gate to a platform account; an admin still grants access to projects.

Password login remains (first-admin setup, IdP outage, `mcp-server/`). Tokens reach the frontend
through a short-lived single-use exchange ticket, never in a URL. Startup fails when SSO is enabled
with an invalid configuration; errors name the setting, never its value. TLS verification is never
disabled: a private CA is supplied with `OIDC_CA_FILE`.

`AUTH_PASSWORD_LOGIN=admins` (added with the login UI, 2026-11-18) limits password sign-in to system
admins, so everyone else must use SSO while admins keep a break-glass path; it is refused at startup
when SSO is off. The login page learns the available methods from the public `GET /v1/auth/config`.

Deferred: Keycloak single logout (local logout only for now), admin or project roles from IdP
groups.
