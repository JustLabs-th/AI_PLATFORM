"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AI_API_BASE, saveSession } from "@/lib/aiAuth";
import { exchangeSsoTicket, fetchProfile } from "@/lib/ssoApi";
import { parseSsoFragment, ssoErrorMessage, ssoStartUrl } from "@/lib/ssoFragment";

/**
 * Owns the SSO round trip on the login page. `startSso` sends the browser to the backend, which sends
 * it to Keycloak; the browser comes back here with `#sso_ticket=...` (or `#sso_error=...`). The
 * fragment is removed from the address bar before anything else happens so a ticket never lingers in
 * history, and the ticket is exchanged exactly once (it is single-use server side).
 */
export function useSsoLogin() {
  const router = useRouter();
  // Decided on the client only, so server and first client render agree (no hydration mismatch).
  const [isCompleting, setIsCompleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const handled = useRef(false);

  useEffect(() => {
    if (handled.current) return; // StrictMode runs effects twice in development
    handled.current = true;
    const callback = parseSsoFragment(window.location.hash);
    if (!callback) return;
    window.history.replaceState(null, "", window.location.pathname + window.location.search);

    // State is set from a microtask, not the effect body — the house pattern for
    // react-hooks/set-state-in-effect (see hooks/useDatasetImages.ts).
    if (callback.kind === "error") {
      Promise.resolve().then(() => setError(ssoErrorMessage(callback.code)));
      return;
    }
    void (async () => {
      await Promise.resolve();
      setIsCompleting(true);
      try {
        const tokens = await exchangeSsoTicket(callback.ticket);
        const user = await fetchProfile(tokens.access_token);
        localStorage.removeItem("loggingOut");
        saveSession(tokens, user);
        router.push("/projects");
      } catch (err) {
        setError(err instanceof Error ? err.message : ssoErrorMessage("failed"));
        setIsCompleting(false);
      }
    })();
  }, [router]);

  const startSso = () => {
    window.location.assign(ssoStartUrl(AI_API_BASE, window.location.origin));
  };

  return { startSso, isCompleting, error };
}
