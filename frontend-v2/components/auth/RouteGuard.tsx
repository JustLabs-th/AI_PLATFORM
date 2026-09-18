"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getAccessToken, isLoggingOut } from "@/lib/aiAuth";

/**
 * Gates every page under app/(app)/ behind a valid session — without this,
 * `/projects` and `/factory-mapping` rendered for anyone regardless of
 * login state (only the failed API calls behind them would eventually
 * notice). Wraps the whole shell (Navbar + Sidebar + page), not just the
 * page content, so an unauthenticated visitor never sees a flash of the
 * authenticated chrome before being redirected.
 *
 * Checks once, on mount — not frontend's original `ProtectedRoute`, which
 * polled every second (`UX_UI_EVALUATION.md` flagged that as unnecessary
 * overhead). This layout also isn't remounted by Next.js when navigating
 * between sibling pages in this group (e.g. /projects -> /factory-mapping),
 * so "once on mount" already means "once per visit to this route group",
 * not "once ever" — a second, jarring gate re-check (and the spinner
 * flashing over the whole shell) doesn't fire on every internal link click.
 * `getAccessToken()` itself still refreshes a near-expiry token, and a
 * fully revoked session surfaces through `aiFetch`'s own 401 handling in
 * whichever page's data hook is active, so an idle timer here would be
 * redundant on top of that, not just wasteful.
 */
export function RouteGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    let cancelled = false;

    // During the click-Logout -> router.push("/") transition, skip the
    // check so it doesn't race the logout's own navigation.
    if (isLoggingOut()) return;

    void getAccessToken().then((token) => {
      if (cancelled) return;
      if (!token) {
        router.push("/");
        return;
      }
      setAuthorized(true);
    });

    return () => {
      cancelled = true;
    };
  }, [router]);

  if (!authorized) {
    return (
      <div className="flex min-h-screen flex-1 items-center justify-center bg-base-100">
        <span className="loading loading-spinner loading-lg text-primary" />
      </div>
    );
  }

  return <>{children}</>;
}
