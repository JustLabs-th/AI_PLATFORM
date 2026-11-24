"use client";

import { useEffect, useState } from "react";
import { fetchAuthConfig, type AuthConfig } from "@/lib/ssoApi";

/** The sign-in methods the backend offers; `null` while the first answer is on its way. */
export function useAuthConfig(): AuthConfig | null {
  const [config, setConfig] = useState<AuthConfig | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void fetchAuthConfig(controller.signal).then((next) => {
      if (!controller.signal.aborted) setConfig(next);
    });
    return () => controller.abort();
  }, []);

  return config;
}
