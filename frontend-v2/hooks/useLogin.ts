"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AI_API_BASE, saveSession, type AiUser } from "@/lib/aiAuth";

interface LoginCredentials {
  employeeId: string;
  password: string;
}

/**
 * Owns the login submit flow: two calls (login, then /v1/auth/me for the
 * profile) because the login endpoint returns tokens only, not the user
 * object. Not routed through aiFetch — there is no access token yet to
 * attach, and the retry/refresh behavior aiFetch adds is meaningless here.
 */
export function useLogin() {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const login = async ({ employeeId, password }: LoginCredentials) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError(null);

    try {
      const loginRes = await fetch(`${AI_API_BASE}/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employee_id: employeeId, password }),
      });
      const tokens = await loginRes.json();
      if (!loginRes.ok || !tokens?.access_token) {
        setError(tokens?.detail || tokens?.title || "Login failed");
        return;
      }

      const meRes = await fetch(`${AI_API_BASE}/v1/auth/me`, {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      const user: AiUser = await meRes.json();
      if (!meRes.ok) {
        setError("Login failed: could not load user profile");
        return;
      }

      localStorage.removeItem("loggingOut");
      saveSession(tokens, user);
      router.push("/projects");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setIsSubmitting(false);
    }
  };

  return { login, isSubmitting, error };
}
