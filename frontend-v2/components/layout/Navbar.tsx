"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import Image from "next/image";
import { LogOut, Menu, Moon, Sun } from "lucide-react";
import { useTheme } from "@/hooks/useTheme";
import { useStoredUser } from "@/hooks/useStoredUser";
import { logout, markLoggingOut } from "@/lib/aiAuth";

/**
 * Top bar for authenticated pages — logo/name, theme toggle, user + logout.
 * Lives in app/(app)/layout.tsx so every route under that group gets it for
 * free; the public Login page ("/") does not render this.
 */
export function Navbar() {
  const router = useRouter();
  const { mode, toggle } = useTheme();
  const user = useStoredUser();

  const handleLogout = () => {
    markLoggingOut();
    logout();
    router.push("/");
  };

  return (
    <header className="navbar h-16 min-h-16 border-b border-base-300 bg-base-100 px-4 md:px-6">
      <div className="flex flex-1 items-center gap-1">
        {/* Opens the drawer defined in app/(app)/layout.tsx — a plain
            checkbox label, no JS state needed for mobile open/close. */}
        <label
          htmlFor="app-drawer"
          aria-label="Open sidebar"
          className="btn btn-ghost btn-square min-h-11 lg:hidden"
        >
          <Menu size={20} />
        </label>

        <Link href="/projects" className="flex min-w-0 items-center gap-2.5 text-base-content">
          <Image src="/logo.png" alt="" width={32} height={32} className="shrink-0" priority />
          <span className="truncate text-base font-bold tracking-wide">SRT AI VISION PLATFORM</span>
        </Link>
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={toggle}
          aria-label={mode === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          className="btn btn-ghost btn-square min-h-11"
        >
          {mode === "dark" ? <Sun size={19} /> : <Moon size={19} />}
        </button>

        <div className="mx-2 hidden text-right sm:block">
          <p className="text-sm leading-tight font-semibold">{user?.name ?? " "}</p>
          <p className="font-mono text-xs leading-tight text-base-content/60">
            {user?.employee_id ?? " "}
          </p>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          aria-label="Sign out"
          className="btn btn-ghost btn-square min-h-11"
        >
          <LogOut size={19} />
        </button>
      </div>
    </header>
  );
}
