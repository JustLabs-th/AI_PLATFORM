# Keycloak SSO rollout (ADR 011, plan.md Phase 1.1 slice 4)

Keycloak 26 runs on `192.168.100.3` behind Caddy as `https://sso.digitalx.srt/auth`; the realm is `srt`.
`ai-service` is an OIDC client; nobody but the Keycloak administrator needs realm access, and **no
password or client secret belongs in this repository or in chat**.

## 1. Keycloak (realm administrator)

1. Realm `srt` -> Clients -> **Import client** -> `deploy/keycloak/ai-platform-client.json`.
   It creates a confidential client `ai-platform`, Standard flow only, PKCE `S256`, no secret yet.
2. Check the redirect URI is exactly `https://tianyan.ai/api/ai/v1/auth/sso/callback`. This is the address
   a browser uses to reach ai-service through the gateway (the deployed frontend, built with `ApiBaseUrl` in `deploy/config.psd1`, calls `https://tianyan.ai/api/ai`).
   Add another URI only if users really reach the API under another name.
3. Clients -> `ai-platform` -> **Credentials**: copy the client secret straight into the ai-service `.env`
   on the backend host (step 3). Do not paste it anywhere else.
4. **Client scopes**: keep the default `roles` scope and "Full scope allowed" so the realm role `tianyan` is
   in the access token (`realm_access.roles`).
5. **Which attribute carries the employee ID?** Clients -> `ai-platform` -> Client scopes -> *Evaluate* ->
   pick a real user -> *Generated access token / ID token*. Look for the employee number (the expected value looks
   like `015298`). The login matches the first of `employee_id`, `employeeNumber`, `srt.adUsername`,
   `preferred_username` that is a **string**. If none carries it, add a User Attribute mapper to a dedicated client
   scope of `ai-platform` (claim name `employee_id`, add to ID token and access token, type String).
6. Assign realm role `tianyan` to the people who may use the platform (already created). A person also needs
   an **active platform user whose Employee ID equals their employee number**; SSO never creates accounts.

## 2. Backend host (192.168.100.5)

```bash
mkdir -p ~/certs
# from the admin workstation: scp E:\Projects\cert\srt-platform-root-ca.crt jmadmin@192.168.100.5:~/certs/
```

Copy the updated `docker-compose.prod.yml` (new `extra_hosts` and the CA mount). Back up `~/.env` first, then add
(values in angle brackets are yours; leave `OIDC_ENABLED` off until step 4):

```bash
OIDC_ENABLED=false
OIDC_ISSUER_URL=https://sso.digitalx.srt/auth/realms/srt
OIDC_CLIENT_ID=ai-platform
OIDC_CLIENT_SECRET=<from Keycloak, step 1.3>
OIDC_REDIRECT_URL=https://tianyan.ai/api/ai/v1/auth/sso/callback
OIDC_FRONTEND_ORIGINS=https://ai.dxfa.srt,https://tianyan.ai
OIDC_REQUIRED_ROLE=tianyan
OIDC_CA_FILE=/etc/ai-service/srt-platform-root-ca.crt
AUTH_PASSWORD_LOGIN=all
```

`OIDC_FRONTEND_ORIGINS` must list every origin that serves the login page: the page sends the browser back to
`window.location.origin`. `AUTH_PASSWORD_LOGIN` stays `all` until SSO is proven (see step 5).

## 3. Release order (`platform-version.yaml` rolling_compatibility: migrations, ai-service, frontend)

1. Migration `038_user_sso_subject.sql` (additive, nullable column + partial unique index; safe for the old image).
2. ai-service image with SSO (`OIDC_ENABLED=false`): `GET /v1/auth/config` now answers, the login page is unchanged.
3. Frontend image with the SSO button (it hides itself while `sso_enabled` is false).

## 4. Switch it on and test (live)

Set `OIDC_ENABLED=true`, recreate only the API container, and check `docker logs` for
`SSO enabled for issuer ...` (a bad setting stops startup and names the setting, never its value). Then:

- `curl -s https://tianyan.ai/api/ai/v1/auth/config` -> `{"password_login":"all","sso_enabled":true}`.
- In a browser: **Sign in with SSO** -> Keycloak -> back to the login page -> `/projects`.
- With a person who lacks role `tianyan` -> "not allowed" message, no session.
- With a Keycloak user that has the role but no platform account -> "No platform account matches".
- Replay the callback URL (browser Back, reload) -> "login session expired", no session.
- Password login still works for an admin.

## 5. Tightening (only after step 4 passes)

`AUTH_PASSWORD_LOGIN=admins` limits passwords to system admins. First make sure the account `mcp-server` logs in
with is an admin, or it will get 403. Keep at least one admin password you can use if Keycloak is down.

## Rollback

`OIDC_ENABLED=false` (and `AUTH_PASSWORD_LOGIN=all`) in `.env`, recreate the API container. The migration is
additive and can stay. Users who signed in through SSO keep their sessions until they expire and can use the
password flow only if they have a password.

## Known limits

- State and tickets are in memory: run one ai-service instance (as today).
- Logout is local only; the Keycloak session may sign the user straight back in.
- Roles and group changes in Keycloak apply at the next SSO login, not to open sessions.
