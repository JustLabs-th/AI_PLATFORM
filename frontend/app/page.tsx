"use client";

import AuthLayout from "../layouts/AuthLayout";
import LoginView from "../views/LoginView";
import { useState, useEffect } from "react";
import { useRouter, usePathname } from "next/navigation";
import { AI_API_BASE, getAccessToken, saveSession, type AiUser } from "@/lib/aiAuth";

const LoginPage: React.FC = () => {
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const isLoginPage = pathname === "/";
  useEffect(() => {
    let cancelled = false;
    void getAccessToken().then((token) => {
      if (!cancelled && token) router.push("/index/ai-initiative");
    });
    return () => {
      cancelled = true;
    };
  }, [router]);


  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const handleLogin = async (data: { code: string; password: string }) => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      // Login returns tokens; a follow-up GET /v1/auth/me fetches the profile.
      const loginRes = await fetch(`${AI_API_BASE}/v1/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employee_id: data.code, password: data.password }),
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
      router.push("/index/ai-initiative");
    } catch (err: any) {
      setError(err?.message || "Login failed");
    } finally {
      setIsSubmitting(false);
    }
  };


  return (
    <AuthLayout isLoginPage={isLoginPage}>
      <LoginView onLogin={handleLogin} error={error} />
    </AuthLayout>
  );
};

export default LoginPage;
