"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useStoredUser } from "@/hooks/useStoredUser";

/**
 * Second gate for admin-only pages, layered on top of RouteGuard (which only
 * proves "logged in"). Menu visibility is not authorization — the backend
 * enforces `is_system_admin` on every `/admin/*` endpoint regardless — this
 * exists purely so a non-admin who navigates here directly sees a redirect
 * instead of a page full of 403 error states. Equivalent to frontend's
 * `ProtectedRoute requireSystemAdmin`.
 */
export function AdminGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const user = useStoredUser();

  useEffect(() => {
    if (user && !user.is_system_admin) router.replace("/projects");
  }, [user, router]);

  if (!user || !user.is_system_admin) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <span className="loading loading-spinner loading-lg text-primary" />
      </div>
    );
  }

  return <>{children}</>;
}
