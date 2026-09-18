"use client";

import { useState, type FormEvent } from "react";
import { Eye, EyeOff, ScanLine } from "lucide-react";
import { useLogin } from "@/hooks/useLogin";

export function LoginForm() {
  const { login, isSubmitting, error } = useLogin();
  const [employeeId, setEmployeeId] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [touched, setTouched] = useState(false);

  const employeeIdInvalid = touched && employeeId.trim() === "";
  const passwordInvalid = touched && password === "";

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!employeeId.trim() || !password) return;
    void login({ employeeId: employeeId.trim(), password });
  };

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

      {/* method="post" is a deliberate defense-in-depth, not the real submit
          path (that's fetch() in useLogin, never a browser navigation) —
          onSubmit's preventDefault() always fires first. But if that handler
          somehow never attaches (a hydration error earlier in the tree, or
          the user submits via Enter before hydration finishes), the browser
          falls back to a native form submission; without an explicit method
          that defaults to GET, which serializes employeeId/password into the
          URL query string — into browser history, server access logs, and
          any Referer header. method="post" makes that fallback safe too. */}
      <form className="mt-8 flex flex-col gap-5" method="post" onSubmit={handleSubmit} noValidate>
        {error && (
          <div role="alert" className="alert alert-error text-sm font-medium">
            <span>{error}</span>
          </div>
        )}

        <label className="fieldset-label flex-col items-start gap-1.5">
          <span className="text-[15px] font-semibold text-base-content">Employee ID</span>
          <input
            type="text"
            name="employeeId"
            autoComplete="username"
            required
            aria-invalid={employeeIdInvalid}
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            placeholder="e.g. 10234"
            className={`input h-12 w-full text-base focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${employeeIdInvalid ? "input-error" : ""}`}
          />
          {employeeIdInvalid && (
            <span className="text-sm font-medium text-error">Enter your employee ID.</span>
          )}
        </label>

        <label className="fieldset-label flex-col items-start gap-1.5">
          <span className="text-[15px] font-semibold text-base-content">Password</span>
          <div className="relative w-full">
            <input
              type={showPassword ? "text" : "password"}
              name="password"
              autoComplete="current-password"
              required
              aria-invalid={passwordInvalid}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`input h-12 w-full pr-11 text-base focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${passwordInvalid ? "input-error" : ""}`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 flex items-center px-3 text-base-content/60 hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          {passwordInvalid && (
            <span className="text-sm font-medium text-error">Enter your password.</span>
          )}
        </label>

        <button
          type="submit"
          disabled={isSubmitting}
          className="btn btn-primary mt-2 h-12 w-full text-base font-bold"
        >
          {isSubmitting && <span className="loading loading-spinner loading-sm" />}
          Sign in
        </button>

        {/* The old frontend linked "Register" to href="#" — a dead link,
            because self-registration isn't a real flow: accounts are
            provisioned by an admin. State that plainly instead of faking
            a link that goes nowhere. */}
        <p className="text-center text-sm font-medium text-base-content/60">
          Need access? Contact your system administrator.
        </p>
      </form>
    </div>
  );
}
