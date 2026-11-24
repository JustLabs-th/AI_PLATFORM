"use client";

import { ScanLine } from "lucide-react";
import { useAuthConfig } from "@/hooks/useAuthConfig";
import { useSsoLogin } from "@/hooks/useSsoLogin";
import { PasswordLoginForm } from "@/components/auth/PasswordLoginForm";

export function LoginForm() {
  const config = useAuthConfig();
  const sso = useSsoLogin();

  const ssoEnabled = config?.ssoEnabled === true;
  const passwordForAdminsOnly = ssoEnabled && config?.passwordLogin === "admins";

  return (
    <div className="w-full max-w-[440px]">
      <div className="mb-8 flex items-center gap-2 text-primary">
        <ScanLine size={20} aria-hidden="true" />
        <span className="text-sm font-bold tracking-wide text-base-content/70 uppercase">
          Sign in
        </span>
      </div>

      <h1 className="text-3xl font-bold tracking-tight">Welcome back</h1>
      <p className="mt-1.5 text-base font-medium text-base-content/70">
        TIANYAN Industrial Vision &amp; Edge AI Platform
      </p>

      <div className="mt-8 flex flex-col gap-5">
        {sso.error && (
          <div role="alert" className="alert alert-error text-sm font-medium">
            <span>{sso.error}</span>
          </div>
        )}

        {sso.isCompleting || config === null ? (
          <div
            role="status"
            className="flex h-32 items-center justify-center gap-3 text-base font-medium text-base-content/70"
          >
            <span className="loading loading-spinner loading-md" aria-hidden="true" />
            {sso.isCompleting ? "Signing you in…" : "Loading…"}
          </div>
        ) : (
          <>
            {ssoEnabled && (
              <button type="button" onClick={sso.startSso} className="btn btn-primary h-12 w-full text-base font-bold">
                Sign in with SSO
              </button>
            )}

            {ssoEnabled && !passwordForAdminsOnly && (
              <div className="divider my-0 text-sm font-medium text-base-content/60">or use your password</div>
            )}

            {passwordForAdminsOnly ? (
              <details className="collapse collapse-arrow border border-base-300">
                <summary className="collapse-title text-sm font-semibold">Administrator sign-in</summary>
                <div className="collapse-content">
                  <PasswordLoginForm emphasis={false} />
                </div>
              </details>
            ) : (
              <PasswordLoginForm emphasis={!ssoEnabled} />
            )}
          </>
        )}

        {/* The old frontend linked "Register" to href="#" — a dead link,
            because self-registration isn't a real flow: accounts are
            provisioned by an admin. State that plainly instead of faking
            a link that goes nowhere. */}
        <p className="text-center text-sm font-medium text-base-content/60">
          Need access? Contact your system administrator.
        </p>
      </div>
    </div>
  );
}
