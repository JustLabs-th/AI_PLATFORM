import assert from "node:assert/strict";
import test from "node:test";
import { validateHttpAuthConfig, withHttpAuthType } from "./httpAuth";
import { secretReferences } from "./secretBindings";

const oauth = {
  base_url: "http://api.local",
  auth_type: "oauth2_client_credentials",
  oauth_token_url: "http://iam.local:7300/oauth/token",
  oauth_client_id: "station-1",
  oauth_client_secret: "${IAM_CLIENT_SECRET}",
  oauth_audience: "THREADLINE",
};

test("header mode needs no OAuth fields", () => {
  assert.deepEqual(validateHttpAuthConfig({ base_url: "http://api", auth_header: "Bearer ${TOKEN}" }), {});
});

test("complete OAuth config with a secret binding is valid", () => {
  assert.deepEqual(validateHttpAuthConfig(oauth), {});
});

test("OAuth requires token URL, client id, and a bound secret", () => {
  const errors = validateHttpAuthConfig({ auth_type: "oauth2_client_credentials" });
  assert.deepEqual(Object.keys(errors).sort(), ["oauth_client_id", "oauth_client_secret", "oauth_token_url"]);
});

test("plaintext or partial client secrets and non-http token URLs are rejected", () => {
  assert.ok(validateHttpAuthConfig({ ...oauth, oauth_client_secret: "hunter2" }).oauth_client_secret);
  assert.ok(validateHttpAuthConfig({ ...oauth, oauth_client_secret: "x${IAM_CLIENT_SECRET}" }).oauth_client_secret);
  assert.ok(validateHttpAuthConfig({ ...oauth, oauth_token_url: "iam.local/oauth/token" }).oauth_token_url);
});

test("switching auth mode keeps only that mode's fields", () => {
  const toHeader = withHttpAuthType({ ...oauth, auth_header: "Bearer x" }, "header");
  assert.equal("auth_type" in toHeader, false);
  assert.equal("oauth_client_secret" in toHeader, false);
  assert.equal(toHeader.auth_header, "Bearer x");

  const toOAuth = withHttpAuthType({ base_url: "http://api", auth_header: "Bearer stale" }, "oauth2_client_credentials");
  assert.equal("auth_header" in toOAuth, false);
  assert.equal(toOAuth.auth_type, "oauth2_client_credentials");
});

test("secretReferences lists tool-config keys only, sorted and de-duplicated", () => {
  const definition = {
    nodes: [
      { id: "a", type: "tool", data: { toolType: "http", config: { ...oauth, headers: { X: "k-${API_KEY}" } } } },
      { id: "b", type: "tool", data: { toolType: "mqtt", config: { password: "${IAM_CLIENT_SECRET}", user: "${lower}" } } },
      { id: "main", type: "python_main", data: { config: { ignored: "${NOT_BOUND}" } } },
    ],
  };
  assert.deepEqual(secretReferences(definition), ["API_KEY", "IAM_CLIENT_SECRET"]);
  assert.deepEqual(secretReferences(null), []);
  assert.deepEqual(secretReferences({ nodes: "nope" }), []);
});
