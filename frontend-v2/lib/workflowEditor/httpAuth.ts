import { isSecretBindingOnly } from "./secretBindings";

export type HttpAuthType = "header" | "oauth2_client_credentials";

export const OAUTH_CONFIG_FIELDS = [
  "oauth_token_url",
  "oauth_client_id",
  "oauth_client_secret",
  "oauth_audience",
] as const;

export function httpAuthType(config: Record<string, unknown>): HttpAuthType {
  return config.auth_type === "oauth2_client_credentials" ? "oauth2_client_credentials" : "header";
}

/**
 * Switch auth mode, dropping the other mode's fields so a switched-away mode
 * never lingers in the published definition. Header mode leaves auth_type
 * absent (its documented default).
 */
export function withHttpAuthType(
  config: Record<string, unknown>,
  authType: HttpAuthType
): Record<string, unknown> {
  const next: Record<string, unknown> = { ...config };
  if (authType === "oauth2_client_credentials") {
    next.auth_type = authType;
    delete next.auth_header;
  } else {
    delete next.auth_type;
    OAUTH_CONFIG_FIELDS.forEach((field) => delete next[field]);
  }
  return next;
}

/** Client-side mirror of ai-service validateHTTPToolConfig, for inline hints. */
export function validateHttpAuthConfig(config: Record<string, unknown>): Record<string, string> {
  const errors: Record<string, string> = {};
  if (httpAuthType(config) !== "oauth2_client_credentials") return errors;
  const text = (field: string) => String(config[field] ?? "").trim();

  const tokenUrl = text("oauth_token_url");
  if (!tokenUrl) {
    errors.oauth_token_url = "Token URL is required";
  } else if (!/^https?:\/\//i.test(tokenUrl) && !isSecretBindingOnly(tokenUrl)) {
    errors.oauth_token_url = "Token URL must start with http:// or https://";
  }
  if (!text("oauth_client_id")) {
    errors.oauth_client_id = "Client ID is required";
  }
  const secret = text("oauth_client_secret");
  if (!secret) {
    errors.oauth_client_secret = "Client secret binding is required";
  } else if (!isSecretBindingOnly(secret)) {
    errors.oauth_client_secret =
      "Must be a ${SECRET_KEY} binding; plaintext secrets are rejected on save.";
  }
  return errors;
}
