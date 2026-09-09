"use client";

import React, { useState, useEffect } from "react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import { SnackbarProvider } from "notistack";
import { useRouter, usePathname } from "next/navigation";

import CircularProgress from "@mui/material/CircularProgress";
import { Box } from "@mui/material";

import { pageRouterSafety } from "@/router";

type ProvidersProps = {
  children: React.ReactNode;
};

// Function to check if user can access the route.
// New AI Service API is a flat 2-tier model (is_system_admin true/false).
// `pageRouterSafety` (router/index.tsx) is the single source of truth for
// navigation: the sidebar shows every item whose `access` is not
// "system_admin" to any authenticated user, so the route guard must allow
// exactly those same routes — otherwise a visible menu item bounces the
// user straight back to About.
const alwaysPublicRoutes = ["/", "/login"];

const nonAdminRoutePrefixes = pageRouterSafety
  .filter((item) => item.access !== "system_admin" && item.path !== "#")
  // strip query strings so "/index/training-ai?tab=factory" style paths match
  .map((item) => item.path.split("?")[0]);

const canAccessRoute = (pathname: string, isAdmin: boolean | null): boolean => {
  if (alwaysPublicRoutes.includes(pathname)) return true;
  if (isAdmin === null) return false;
  if (isAdmin) return true;
  return nonAdminRoutePrefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(prefix + "/"),
  );
};

export const Providers: React.FC<ProvidersProps> = ({ children }) => {
  const router = useRouter();
  const pathname = usePathname();
  const [themeMode, setThemeMode] = useState<"light" | "dark">("dark");
  const [mounted, setMounted] = useState<boolean>(false);
  const [isCheckingAccess, setIsCheckingAccess] = useState<boolean>(true);

  // Load theme from localStorage
  useEffect(() => {
    const savedTheme = localStorage.getItem("theme") as "light" | "dark";
    if (savedTheme) {
      setThemeMode(savedTheme);
    } else {
      const prefersDark = window.matchMedia(
        "(prefers-color-scheme: dark)"
      ).matches;
      setThemeMode(prefersDark ? "dark" : "light");
    }
    setMounted(true);
  }, []);

  // Listen for theme changes from navbar
  useEffect(() => {
    const handleThemeChange = (
      event: CustomEvent<{ theme: "light" | "dark" }>
    ) => {
      setThemeMode(event.detail.theme);
    };
    window.addEventListener("themeChanged", handleThemeChange as EventListener);
    return () => {
      window.removeEventListener(
        "themeChanged",
        handleThemeChange as EventListener
      );
    };
  }, []);

  // Check route access based on role
  useEffect(() => {
    if (!mounted || !pathname) {
      setIsCheckingAccess(true);
      return;
    }

    // New AI Service API's User object — a single object (not an array),
    // written by saveSession() in lib/aiAuth.ts at login.
    const userDataStr = localStorage.getItem("userData");
    let isAdmin: boolean | null = null;
    if (userDataStr) {
      try {
        const parsed = JSON.parse(userDataStr);
        isAdmin = parsed?.is_system_admin === true;
      } catch {
        isAdmin = null;
      }
    }

    // Check if user has access to current route
    const hasAccess = canAccessRoute(pathname, isAdmin);
    if (!hasAccess) {
      router.push("/index/about");
      setIsCheckingAccess(true);
    } else {
      setIsCheckingAccess(false);
    }
  }, [pathname, mounted, router]);

  // Create theme based on current mode
  const theme = createTheme({
    palette: {
      mode: themeMode,
      primary: {
        main: "#1976d2",
      },
      secondary: {
        main: "#dc004e",
      },
    },
  });

  // Avoid hydration mismatch - show default theme until mounted
  if (!mounted) {
    const defaultTheme = createTheme({
      palette: {
        mode: "light",
      },
    });

    return (
      <ThemeProvider theme={defaultTheme}>
        <CssBaseline />
        {children}
      </ThemeProvider>
    );
  }

  // Show loading while checking access (prevents flash of unauthorized content)
  if (
    isCheckingAccess &&
    pathname &&
    !pathname.startsWith("/") &&
    pathname !== "/login"
  ) {
    return (
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <Box
          sx={{
            display: "flex",
            justifyContent: "center",
            alignItems: "center",
            minHeight: "100vh",
          }}
        >
          <CircularProgress />
        </Box>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <SnackbarProvider
        maxSnack={3}
        anchorOrigin={{ vertical: "top", horizontal: "right" }}
        autoHideDuration={3000}
      >
        {children}
      </SnackbarProvider>
    </ThemeProvider>
  );
};
