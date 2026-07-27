"use client";

import React, { useState, useEffect } from "react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import CssBaseline from "@mui/material/CssBaseline";
import { SnackbarProvider } from "notistack";
import { useRouter, usePathname } from "next/navigation";

import CircularProgress from "@mui/material/CircularProgress";
import { useMediaQuery, useTheme, Box } from "@mui/material";

type ProvidersProps = {
  children: React.ReactNode;
};

// Function to check if user can access the route.
// New AI Service API is a flat 2-tier model (is_system_admin true/false) —
// the old 3-tier role (1=Superadmin/2=Admin/3=User) collapses here: Admin
// (2) merges into plain User (3), which was already the most restrictive
// tier (About-only) — the former dashboard route has been removed.
// equivalent middle tier at all.
const canAccessRoute = (pathname: string, isAdmin: boolean | null): boolean => {
  const publicRoutes = ["/", "/login", "/index/about", "/index/document"];
  if (publicRoutes.includes(pathname)) return true;
  if (isAdmin === null) return false;
  if (isAdmin) return true;
  return pathname === "/index/about";
};

export const Providers: React.FC<ProvidersProps> = ({ children }) => {
  const router = useRouter();
  const themex = useTheme();
  const pathname = usePathname();
  const [themeMode, setThemeMode] = useState<"light" | "dark">("dark");
  const [mounted, setMounted] = useState<boolean>(false);
  const [isCheckingAccess, setIsCheckingAccess] = useState<boolean>(true);
  const isMobile = useMediaQuery(themex.breakpoints.down("sm"));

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
