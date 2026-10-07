"use client";

import type { ReactNode } from "react";
import { Lock } from "lucide-react";
import { httpAuthType, validateHttpAuthConfig, withHttpAuthType, type HttpAuthType } from "@/lib/workflowEditor/httpAuth";
import { isSecretBindingOnly } from "@/lib/workflowEditor/secretBindings";

interface HttpConfigProps {
  config: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
}

function Field({
  label,
  required,
  hint,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-base-content/60">
        {label}
        {required && <span className="text-error"> *</span>}
      </span>
      {children}
      {error ? (
        <span className="text-[0.7rem] text-error">{error}</span>
      ) : (
        hint && <span className="text-[0.7rem] text-base-content/40">{hint}</span>
      )}
    </label>
  );
}

/**
 * HTTP tool node. Header mode sends a fixed Authorization value; OAuth2
 * client-credentials mode lets the Edge request, cache, and renew a token.
 * The client secret is only ever a ${KEY} reference — its value is entered
 * per deployment in the Deploy dialog (ADR 008).
 */
export function HttpConfig({ config, onChange }: HttpConfigProps) {
  const set = (key: string, value: unknown) => onChange({ ...config, [key]: value });
  const text = (key: string) => String(config[key] ?? "");
  const authType = httpAuthType(config);
  const errors = validateHttpAuthConfig(config);
  const secret = text("oauth_client_secret");

  return (
    <div className="flex flex-col gap-3">
      <Field label="Base URL" required hint="Target server base address; ${KEY} bindings are allowed.">
        <input
          type="text"
          className="input input-sm w-full font-mono"
          placeholder="https://api.factory-system.com/v1"
          value={text("base_url")}
          onChange={(e) => set("base_url", e.target.value)}
        />
      </Field>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Timeout (s)">
          <input
            type="number"
            className="input input-sm w-full"
            min={1}
            max={300}
            value={Number(config.timeout_seconds ?? 30)}
            onChange={(e) => set("timeout_seconds", Math.max(1, Number(e.target.value) || 30))}
          />
        </Field>
        <Field label="Health check path">
          <input
            type="text"
            className="input input-sm w-full font-mono"
            placeholder="/health"
            value={text("health_check_path")}
            onChange={(e) => set("health_check_path", e.target.value)}
          />
        </Field>
        <Field label="Health interval (s)">
          <input
            type="number"
            className="input input-sm w-full"
            min={5}
            max={300}
            value={Number(config.health_check_interval_sec ?? 30)}
            onChange={(e) => set("health_check_interval_sec", Math.max(5, Number(e.target.value) || 30))}
          />
        </Field>
      </div>

      <Field
        label="Authentication"
        hint={
          authType === "oauth2_client_credentials"
            ? "The Edge requests, caches, and renews an access token by itself."
            : "Send a fixed Authorization header with every request."
        }
      >
        <select
          className="select select-sm w-full"
          value={authType}
          onChange={(e) => onChange(withHttpAuthType(config, e.target.value as HttpAuthType))}
        >
          <option value="header">Authorization header</option>
          <option value="oauth2_client_credentials">OAuth2 client credentials</option>
        </select>
      </Field>

      {authType === "header" ? (
        <Field label="Authorization header" hint="Use a ${KEY} binding for secret tokens, e.g. Bearer ${API_TOKEN}.">
          <input
            type="text"
            className="input input-sm w-full font-mono"
            placeholder="Bearer ${API_SECRET_TOKEN}"
            value={text("auth_header")}
            onChange={(e) => set("auth_header", e.target.value)}
          />
        </Field>
      ) : (
        <>
          <Field label="Token URL" required error={errors.oauth_token_url} hint="Full URL of the identity provider token endpoint.">
            <input
              type="text"
              className={`input input-sm w-full font-mono ${errors.oauth_token_url ? "input-error" : ""}`}
              placeholder="https://iam.example.local/oauth/token"
              value={text("oauth_token_url")}
              onChange={(e) => set("oauth_token_url", e.target.value)}
            />
          </Field>
          <Field label="Client ID" required error={errors.oauth_client_id} hint="Service account client ID (literal or ${KEY}).">
            <input
              type="text"
              className={`input input-sm w-full font-mono ${errors.oauth_client_id ? "input-error" : ""}`}
              value={text("oauth_client_id")}
              onChange={(e) => set("oauth_client_id", e.target.value)}
            />
          </Field>
          <Field
            label="Client secret binding"
            required
            error={errors.oauth_client_secret}
            hint="The value is entered when deploying and is never stored in the Workflow."
          >
            <label className={`input input-sm w-full font-mono ${errors.oauth_client_secret ? "input-error" : ""}`}>
              <Lock size={12} className={isSecretBindingOnly(secret) ? "text-primary" : "text-base-content/40"} />
              <input
                type="text"
                className="grow"
                placeholder="${IAM_CLIENT_SECRET}"
                spellCheck={false}
                autoComplete="off"
                value={secret}
                onChange={(e) => set("oauth_client_secret", e.target.value)}
              />
            </label>
          </Field>
          <Field label="Audience" hint="Optional audience sent with the token request.">
            <input
              type="text"
              className="input input-sm w-full font-mono"
              placeholder="THREADLINE"
              value={text("oauth_audience")}
              onChange={(e) => set("oauth_audience", e.target.value)}
            />
          </Field>
        </>
      )}
    </div>
  );
}
