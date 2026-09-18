"use client";

import { getStoredUser } from "@/lib/aiAuth";

/**
 * Placeholder landing page after login — proves the session round-trip
 * (login -> redirect -> stored session, read here and in the Navbar) end
 * to end. Not a real dashboard; see plan.md Phase 14 "Left" for the actual
 * feature-area work. Logout lives in the Navbar, not this page.
 *
 * No auth check of its own — app/(app)/layout.tsx's RouteGuard already
 * gates every page in this group before it renders.
 */
export default function DashboardPage() {
  const user = getStoredUser();

  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-4 p-8">
      <span className="badge badge-success badge-outline font-mono text-xs uppercase">
        session active
      </span>
      <h1 className="text-2xl font-bold">
        Welcome, {user?.name ?? "operator"}
      </h1>
      <p className="text-base-content/60">
        Employee ID <span className="font-mono">{user?.employee_id}</span>
      </p>
    </main>
  );
}
