-- 038: Keycloak SSO binding. users.sso_subject holds the OIDC `sub` once a person has signed in
-- through SSO. NULL means "never used SSO". It is set once and never overwritten by the application.
ALTER TABLE users
    ADD COLUMN IF NOT EXISTS sso_subject TEXT
    CHECK (sso_subject IS NULL OR (length(sso_subject) BETWEEN 1 AND 255));

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_sso_subject
    ON users (sso_subject) WHERE sso_subject IS NOT NULL;
