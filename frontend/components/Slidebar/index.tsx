"use client";

import * as React from "react";
import { clearSession, markLoggingOut, isLoggingOut, aiFetch, getAccessToken } from "@/lib/aiAuth";
import Box from "@mui/material/Box";
import Drawer from "@mui/material/Drawer";
import List from "@mui/material/List";
import Divider from "@mui/material/Divider";
import ListItem from "@mui/material/ListItem";
import ListItemButton from "@mui/material/ListItemButton";
import ListItemIcon from "@mui/material/ListItemIcon";
import ListItemText from "@mui/material/ListItemText";
import Typography from "@mui/material/Typography";
import Avatar from "@mui/material/Avatar";
import Button from "@mui/material/Button";
import IconButton from "@mui/material/IconButton";
import { usePathname, useRouter } from "next/navigation";
import { pageRouterSafety } from "../../router/index";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import Collapse from "@mui/material/Collapse";
import Image from "next/image";
import LightModeIcon from "@mui/icons-material/LightMode";
import DarkModeIcon from "@mui/icons-material/DarkMode";
import LogoutIcon from "@mui/icons-material/Logout";
import Tooltip from "@mui/material/Tooltip";
import Switch from "@mui/material/Switch";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import { useTheme } from "@mui/material/styles";
import InfoIcon from "@mui/icons-material/Info";
import FolderIcon from "@mui/icons-material/Folder";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import SearchIcon from "@mui/icons-material/Search";
import Popover from "@mui/material/Popover";
import TextField from "@mui/material/TextField";
import InputAdornment from "@mui/material/InputAdornment";
import NodeIcon from "../../public/pmis_white.png";

interface TemporaryDrawerProps {
  drawerWidth?: number;
  mobileOpen?: boolean;
  setMobileOpen?: (value: boolean) => void;
  isMobile?: boolean;
  onCollapseChange?: (collapsed: boolean) => void;
}

const ResponsiveDrawer: React.FC<TemporaryDrawerProps> = ({
  drawerWidth = 272,
  mobileOpen = false,
  setMobileOpen = () => {},
  isMobile,
  onCollapseChange,
}) => {
  const router = useRouter();
  const theme = useTheme();
  const currentPath = usePathname();
  const isDark = theme.palette.mode === "dark";
  const [darkMode, setDarkMode] = React.useState<boolean>(false);
  const [userData, setUserData] = React.useState<any>(null);
  const [collapsed, setCollapsed] = React.useState<boolean>(false);

  // ── Submenu (e.g. "AI Vision Studio" -> Training Model / Model Testing /
  // ...) — which parent item is expanded, and which child tab is active for
  // highlighting. TRAINING_AI_TAB_EVENT mirrors the event name in
  // app/index/training-ai/page.tsx (raw string, same convention as the
  // existing "themeChanged" event between Navbar/providers.tsx) — dispatched
  // by that page whenever its own in-page Tabs bar changes tab, so this
  // sidebar's highlighting stays in sync even without a navigation.
  // Starts expanded by default (per request) rather than collapsed — stays
  // open across every page, not just while actually on training-ai, until
  // the user clicks it closed themselves.
  const [expandedPath, setExpandedPath] = React.useState<string | null>("/index/training-ai");
  const [activeSubTab, setActiveSubTab] = React.useState<number | null>(null);
  const TRAINING_AI_TAB_EVENT = "trainingAiTabChange";

  // Auto-expand + read the current tab from ?tab=<slug> whenever the path
  // itself changes (covers a fresh navigation/reload landing directly on a
  // submenu link). Uses plain window.location.search rather than
  // next/navigation's useSearchParams to avoid that hook's Suspense-boundary
  // requirement here.
  React.useEffect(() => {
    if (currentPath !== "/index/training-ai") return;
    setExpandedPath("/index/training-ai");
    const slug = new URLSearchParams(window.location.search).get("tab");
    const tabBySlug: Record<string, number> = {
      training: 0,
      testing: 1,
      labeling: 2,
      mimic: 3,
      factory: 4,
      deploy: 5,
    };
    setActiveSubTab(slug ? (tabBySlug[slug] ?? 0) : 0);
  }, [currentPath]);

  // The training-ai page dispatches this on its own in-page tab clicks, so
  // this sidebar's highlighting stays correct without needing a navigation.
  React.useEffect(() => {
    const onTabEvent = (e: Event) => {
      const idx = (e as CustomEvent<number>).detail;
      if (typeof idx === "number") setActiveSubTab(idx);
    };
    window.addEventListener(TRAINING_AI_TAB_EVENT, onTabEvent);
    return () => window.removeEventListener(TRAINING_AI_TAB_EVENT, onTabEvent);
  }, []);

  const collapsedWidth = 76;
  const textColor = isDark ? "#F4F5F7" : "#111827";

  // ── Quick project shortcuts — jump straight into a project's detail page
  // (app/index/ai-initiative/[key]) without opening the project list first.
  // a card first. Metadata only (id/key/name), never image bytes, so this
  // is cheap even fetched in bulk (same limit=100 the ai-initiative list
  // page itself uses) — fetched once, filtered client-side by the popover's
  // search box rather than round-tripping to the server per keystroke.
  interface QuickProject { project_key: string; name: string; description?: string; }
  const [quickProjects, setQuickProjects] = React.useState<QuickProject[]>([]);
  const [quickProjectsAnchor, setQuickProjectsAnchor] = React.useState<HTMLElement | null>(null);
  const [quickProjectSearch, setQuickProjectSearch] = React.useState("");

  React.useEffect(() => {
    let cancelled = false;
    aiFetch(`/projects?limit=100&offset=0`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (cancelled || !body) return;
        setQuickProjects(body.data || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredQuickProjects = quickProjectSearch.trim()
    ? quickProjects.filter((p) => p.name.toLowerCase().includes(quickProjectSearch.trim().toLowerCase()))
    : quickProjects;

  const quickProjectAvatarColors = ["#EF4444", "#F97316", "#F59E0B", "#22C55E", "#06B6D4", "#3B82F6", "#8B5CF6", "#EC4899"];
  const quickProjectAvatarColor = (seed: string) => {
    let hash = 0;
    for (let i = 0; i < seed.length; i++) hash = seed.charCodeAt(i) + ((hash << 5) - hash);
    return quickProjectAvatarColors[Math.abs(hash) % quickProjectAvatarColors.length];
  };

  const [expired, setExpired] = React.useState<boolean>(false);

  React.useEffect(() => {
    let cancelled = false;
    const checkToken = async () => {
      if (isLoggingOut()) return; // avoid flashing the amber "expired" panel mid-logout
      // getAccessToken() refreshes via the refresh token when the access
      // token is expired/near-expiry, rather than just reading its own
      // short-lived expiry timestamp — keeps this panel in sync with
      // ProtectedRoute's own (same-logic) check instead of flashing "expired"
      // on the access token's short TTL while the page itself stays usable.
      const token = await getAccessToken();
      if (cancelled) return;
      setExpired(!token);

      // Re-sync userData too — it's normally only read once at mount, but a
      // failed background token refresh (aiFetch's retry-once-then-give-up
      // path) calls clearSession() elsewhere in the app, wiping userData
      // from localStorage without this component knowing. Without this,
      // the account panel below can keep showing a stale identity even
      // after the session is actually dead.
      const raw = localStorage.getItem("userData");
      if (!raw) {
        setUserData((prev: any) => (prev === null ? prev : null));
        return;
      }
      try {
        setUserData((prev: any) => (raw === JSON.stringify(prev) ? prev : JSON.parse(raw)));
      } catch {
        // leave userData as-is on a transient parse failure
      }
    };
    // ตรวจสอบทันทีเมื่อ mount
    checkToken();
    // ตรวจสอบทุก 1 วินาที (1000 ms)
    const intervalId = setInterval(checkToken, 1000);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, []);
  // Load userData and theme safely in the browser
  React.useEffect(() => {
    if (typeof window !== "undefined") {
      // New AI Service API's User object — a single object (not an array),
      // written by saveSession() in lib/aiAuth.ts at login.
      const raw = localStorage.getItem("userData");
      if (raw) {
        try {
          setUserData(JSON.parse(raw));
        } catch (err) {
          console.error("Failed to parse userData:", err);
        }
      }

      // Load theme
      const savedTheme = localStorage.getItem("theme");
      if (savedTheme) {
        setDarkMode(savedTheme === "dark");
      } else {
        setDarkMode(window.matchMedia("(prefers-color-scheme: dark)").matches);
      }

      // Load collapsed state — default to expanded when a browser has never
      // saved a preference yet (e.g. a fresh profile on a newly-visited
      // production host), matching what a first-time visitor should see.
      const savedCollapsed = localStorage.getItem("drawerCollapsed");
      const initialCollapsed = savedCollapsed ? savedCollapsed === "true" : false;
      setCollapsed(initialCollapsed);
      onCollapseChange?.(initialCollapsed); // Notify parent on initial load
    }
  }, [onCollapseChange]);

  const handleCloseUserMenu = () => {
    markLoggingOut();
    const refreshToken = localStorage.getItem("userRefreshToken");
    if (refreshToken) {
      // Best-effort — don't block navigating away on this
      fetch(`${process.env.NEXT_PUBLIC_AI_API_BASE_URL || "https://192.168.89.15/api/ai"}/v1/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      }).catch(() => {});
    }
    clearSession();
    router.push("/");
  };

  const handleThemeToggle = () => {
    const newMode = !darkMode;
    setDarkMode(newMode);
    localStorage.setItem("theme", newMode ? "dark" : "light");
    window.dispatchEvent(
      new CustomEvent("themeChanged", {
        detail: { theme: newMode ? "dark" : "light" },
      })
    );
  };

  const handleToggleCollapse = () => {
    const newCollapsed = !collapsed;
    setCollapsed(newCollapsed);
    localStorage.setItem("drawerCollapsed", newCollapsed.toString());
    onCollapseChange?.(newCollapsed); // Notify parent
  };

  // Compute initials safely
  const initials = React.useMemo(() => {
    if (!userData?.name) return "";
    const parts = userData.name.trim().split(" ");
    return parts.map((word: any) => word[0]).join("");
  }, [userData]);

  const currentDrawerWidth = collapsed ? collapsedWidth : drawerWidth;

  // ── Enterprise, minimal palette ────────────────────────────────────────
  const accent = "#2563EB";
  const surfaceBorder = isDark ? "rgba(255,255,255,0.06)" : "rgba(15,23,42,0.06)";
  const hoverBg = isDark ? "rgba(255,255,255,0.04)" : "rgba(15,23,42,0.035)";
  const activeBg = isDark ? "rgba(37,99,235,0.14)" : "rgba(37,99,235,0.07)";
  const mutedText = isDark ? "rgba(255,255,255,0.56)" : "rgba(15,23,42,0.55)";
  const isSystemAdmin = userData?.is_system_admin === true;
  const visibleNavItems = pageRouterSafety.filter(
    (item) =>
      item.title.toLowerCase() !== "logout" &&
      (item.access !== "system_admin" || isSystemAdmin),
  );
  const sectionLabels = {
    workspace: "Workspace",
    administration: "Administration",
    system: "System",
  } as const;

  const drawerContent = (
    <Box
      sx={{
        width: currentDrawerWidth,
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        position: "relative",
        bgcolor: "background.paper",
        borderRight: `1px solid ${surfaceBorder}`,
        transition: "width 0.25s cubic-bezier(.4,0,.2,1)",
      }}
    >
      {/* Top Menu */}
      <Box sx={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
        {/* Header with Logo */}
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: collapsed ? "center" : "flex-start",
            px: collapsed ? 0 : 2.5,
            minHeight: 64,
            borderBottom: `1px solid ${surfaceBorder}`,
          }}
        >
          {!collapsed ? (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
              <Box
                component="svg"
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 24 24"
                sx={{
                  width: 28,      
                  height: 28,  
                  flexShrink: 0,  
                  display: "block",
                }}
              >
                <path d="M6.336 8.919v6.162l5.335-3.083L6.337 8.92z" fill="#1C54E3" />
                <path d="M21.394 5.288s-.006-.006-.01-.006L17.01 2.754 6.336 8.92l5.335 3.082 9.701-5.6.016-.01a.635.635 0 00.006-1.1v-.003z" fill="#AA9AFF" />
                <path d="M21.71 12.465a.62.62 0 00-.316.085s-.006 0-.009.003l-4.375 2.528 5.05 2.915h.006a2.06 2.06 0 00.28-1.04v-3.855a.637.637 0 00-.636-.636z" fill="#00EAD1" />
                <path d="M22.06 17.996l-5.05-2.915L6.34 21.242l4.27 2.465s.016.006.022.012a2.102 2.102 0 002.093 0c.006-.003.016-.006.022-.012l8.538-4.93c.003 0 .006-.003.01-.006.321-.183.589-.45.775-.772h-.006l-.004-.003z" fill="#00CEC9" />
                <path d="M11.672 11.998l-5.336 3.083-1.444.832-3.605 2.083H1.28c.173.303.416.555.709.738l.078.044.016.01.02.012 4.232 2.442 10.671-6.161-5.335-3.082z" fill="#00EAD1" />
                <path d="M12.74.29c-.1-.06-.208-.107-.315-.148-.02-.006-.038-.016-.057-.022a2.121 2.121 0 00-.7-.12c-.233 0-.457.038-.668.11l-.031.01a2.196 2.196 0 00-.372.17L2.068 5.222s-.003 0-.006.003c-.324.183-.592.451-.781.773h.006l5.049 2.918L17.01 2.758 12.74.29z" fill="#7347FF" />
                <path d="M1.287 6.001H1.28A2.06 2.06 0 001 7.041v9.915c0 .378.1.735.28 1.043h.007l5.049-2.918V8.919l-5.05-2.918z" fill="#0423DA" />
              </Box>

              <Typography
                noWrap
                sx={{
                  fontSize: "1.3rem",
                  fontWeight: 800,
                  fontFamily: `"Inter","Segoe UI",sans-serif`,
                  letterSpacing: "-0.01em",
                  lineHeight: 1,
                  whiteSpace: "nowrap",
                  userSelect: "none",
                }}
              >
                <Box component="span" sx={{ color: textColor }}>
                  PMIS
                </Box>{" "}
                <Box component="span" sx={{ color: accent, fontWeight: 800 }}>
                  SMART AI
                </Box>
                <Box component="span" sx={{ color: mutedText, fontWeight: 800 }}>
                  {" "}SRT
                </Box>
              </Typography>
            </Box>
          ) : (
            <Box
              sx={{
                width: 32,
                height: 32,
                borderRadius: 1.5,
                bgcolor: accent,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Typography sx={{ color: "#fff", fontWeight: 800, fontSize: "0.85rem" }}>
                S
              </Typography>
            </Box>
          )}
        </Box>

        <List sx={{ flex: 1, overflowY: "auto", px: collapsed ? 1 : 1.5, py: 1.5 }}>
          {/* Quick project shortcuts — jump straight into a project instead of
              opening the project list and clicking a card. A single button that opens a
              searchable popover (not an inline expand — keeps the sidebar's
              own height stable regardless of how many projects exist).
              Hidden while collapsed (icon rail has no room for it) and while
              there are no projects to show yet. */}
          {!collapsed && quickProjects.length > 0 && (
            <Box sx={{ mb: 1.5 }}>
              <ListItemButton
                onClick={(e) => setQuickProjectsAnchor(e.currentTarget)}
                sx={{
                  minHeight: 38,
                  borderRadius: 1.5,
                  px: 1.25,
                  color: theme.palette.text.secondary,
                  bgcolor: quickProjectsAnchor ? activeBg : "transparent",
                  "&:hover": { bgcolor: hoverBg, color: accent },
                }}
              >
                <ListItemIcon sx={{ minWidth: 30, color: mutedText, "& svg": { fontSize: "1.05rem" } }}>
                  <FolderIcon />
                </ListItemIcon>
                <ListItemText
                  primary="AI Project Explorer"
                  primaryTypographyProps={{ fontSize: "0.82rem", fontWeight: 700, color: "inherit" }}
                />
                <SearchIcon sx={{ fontSize: "1rem", color: mutedText }} />
              </ListItemButton>
              <Divider sx={{ mt: 1.5, borderColor: surfaceBorder }} />

              <Popover
                open={!!quickProjectsAnchor}
                anchorEl={quickProjectsAnchor}
                onClose={() => {
                  setQuickProjectsAnchor(null);
                  setQuickProjectSearch("");
                }}
                anchorOrigin={{ vertical: "top", horizontal: "right" }}
                transformOrigin={{ vertical: "top", horizontal: "left" }}
                // Same look as the "Add Member" dialog (app/index/manage-member) for
                // visual consistency across the app — theme paper background, a
                // divider-colored border, no MUI dark-mode elevation overlay tint.
                // ml is generous (not just enough to clear the button's own padded
                // edge) so the panel never visually touches/overlaps the sidebar.
                PaperProps={{
                  sx: {
                    width: 300,
                    ml: 2.5,
                    borderRadius: "12px",
                    border: "1px solid",
                    borderColor: "divider",
                    backgroundImage: "none",
                    bgcolor: "background.paper",
                    boxShadow: "none",
                  },
                }}
              >
                <Box sx={{ p: 1.25, borderBottom: `1px solid ${surfaceBorder}` }}>
                  <TextField
                    autoFocus
                    fullWidth
                    size="small"
                    placeholder="Search projects…"
                    value={quickProjectSearch}
                    onChange={(e) => setQuickProjectSearch(e.target.value)}
                    InputProps={{
                      startAdornment: (
                        <InputAdornment position="start">
                          <SearchIcon sx={{ fontSize: "1.05rem", color: mutedText }} />
                        </InputAdornment>
                      ),
                    }}
                    sx={{ "& .MuiOutlinedInput-root": { borderRadius: 1.5, fontSize: "0.85rem" } }}
                  />
                </Box>
                <List
                  disablePadding
                  sx={{
                    maxHeight: 320,
                    overflowY: "auto",
                    p: 0.75,
                    // Still scrollable — just hide the visible scrollbar track/thumb.
                    scrollbarWidth: "none", // Firefox
                    msOverflowStyle: "none", // old Edge/IE
                    "&::-webkit-scrollbar": { display: "none" }, // Chrome/Safari/new Edge
                  }}
                >
                  {filteredQuickProjects.length === 0 ? (
                    <Typography sx={{ px: 1.5, py: 2, fontSize: "0.8rem", color: mutedText, textAlign: "center" }}>
                      No projects found.
                    </Typography>
                  ) : (
                    filteredQuickProjects.map((p) => {
                      const active = currentPath === `/index/ai-initiative/${p.project_key}`;
                      return (
                        <ListItemButton
                          key={p.project_key}
                          onClick={() => {
                            router.push(`/index/ai-initiative/${p.project_key}`);
                            setQuickProjectsAnchor(null);
                            setQuickProjectSearch("");
                          }}
                          sx={{
                            alignItems: "flex-start",
                            borderRadius: 1.25,
                            gap: 1.25,
                            mb: 0.25,
                            py: 0.75,
                            color: active ? accent : theme.palette.text.secondary,
                            bgcolor: active ? activeBg : "transparent",
                            "&:hover": { bgcolor: active ? activeBg : hoverBg, color: accent },
                          }}
                        >
                          <Avatar
                            sx={{
                              width: 26,
                              height: 26,
                              mt: 0.25,
                              fontSize: "0.7rem",
                              fontWeight: 700,
                              bgcolor: quickProjectAvatarColor(p.project_key),
                              color: "#fff",
                              flexShrink: 0,
                            }}
                          >
                            {p.name.charAt(0).toUpperCase()}
                          </Avatar>
                          <Box sx={{ minWidth: 0, flex: 1 }}>
                            <Typography
                              noWrap
                              sx={{ fontSize: "0.82rem", fontWeight: active ? 600 : 500, color: "inherit" }}
                            >
                              {p.name}
                            </Typography>
                            <Typography
                              sx={{
                                fontSize: "0.72rem",
                                color: mutedText,
                                display: "-webkit-box",
                                WebkitLineClamp: 1,
                                WebkitBoxOrient: "vertical",
                                overflow: "hidden",
                              }}
                            >
                              {p.description || "No description."}
                            </Typography>
                          </Box>
                        </ListItemButton>
                      );
                    })
                  )}
                </List>
                <Box sx={{ borderTop: `1px solid ${surfaceBorder}`, p: 0.75 }}>
                  <ListItemButton
                    onClick={() => {
                      router.push("/index/ai-initiative");
                      setQuickProjectsAnchor(null);
                      setQuickProjectSearch("");
                    }}
                    sx={{
                      minHeight: 34,
                      borderRadius: 1.25,
                      color: accent,
                      "&:hover": { bgcolor: hoverBg },
                    }}
                  >
                    <ListItemText
                      primary="View all projects"
                      primaryTypographyProps={{ fontSize: "0.8rem", fontWeight: 700, color: "inherit" }}
                    />
                    <ArrowForwardIcon sx={{ fontSize: "0.9rem" }} />
                  </ListItemButton>
                </Box>
              </Popover>
            </Box>
          )}

          {visibleNavItems
            .map((item, itemIndex) => {
              const previousItem = visibleNavItems[itemIndex - 1];
              const startsSection = !previousItem || previousItem.section !== item.section;
              // New API is a flat 2-tier model (is_system_admin true/false) — the old
              // 3-tier EMP_ASSIGNRIGHTS ("1"=Superadmin/"2"=Admin/"3"=User) collapses
              // here: anyone not a system admin gets the same restricted nav the old
              // role "3" (plain User) did.
              const isAdmin = isSystemAdmin;
              const trainingTab = item.path.match(/[?&]tab=([^&]+)/)?.[1];
              const trainingTabIndex =
                trainingTab === "mimic" ? 3 : trainingTab === "factory" ? 4 : null;
              const isActive = trainingTabIndex !== null
                ? currentPath === "/index/training-ai" && activeSubTab === trainingTabIndex
                : currentPath === item.path;
              const hasChildren = !!item.children && item.children.length > 0;
              const isExpanded = hasChildren && expandedPath === item.path;

              return (
                <React.Fragment key={item.title}>
                  {startsSection && !collapsed && (
                    <Typography
                      sx={{
                        fontSize: "0.66rem",
                        fontWeight: 700,
                        letterSpacing: "0.08em",
                        textTransform: "uppercase",
                        color: mutedText,
                        px: 1.25,
                        mt: itemIndex === 0 ? 0 : 2,
                        mb: 1,
                        display: "block",
                      }}
                    >
                      {sectionLabels[item.section]}
                    </Typography>
                  )}
                  <ListItem
                    disablePadding
                    sx={{ mb: 0.5 }}
                  >
                    <Tooltip title={collapsed ? item.title : ""} placement="right" arrow>
                      <ListItemButton
                        onClick={() => {
                          // Parent with a submenu is just a group header now (its own
                          // children own the real pages) — clicking it only opens/closes
                          // the submenu instead of also navigating to item.path, which
                          // used to dump the user onto the old training-ai page's default
                          // "Training Pipeline" tab even though that's not what any of
                          // the submenu entries point at anymore.
                          if (hasChildren) {
                            setExpandedPath(isExpanded ? null : item.path);
                          } else {
                            router.push(item.path);
                          }
                        }}
                        sx={{
                          position: "relative",
                          minHeight: 42,
                          borderRadius: 1.5,
                          px: collapsed ? 1 : 1.25,
                          justifyContent: collapsed ? "center" : "flex-start",
                          gap: collapsed ? 0 : 1.25,
                          overflow: "hidden",
                          transition: "background-color .15s ease, color .15s ease",
                          color: isActive ? accent : theme.palette.text.secondary,
                          bgcolor: isActive ? activeBg : "transparent",

                          "&::before": {
                            content: '""',
                            position: "absolute",
                            left: 0,
                            top: 8,
                            bottom: 8,
                            width: 3,
                            borderRadius: 4,
                            bgcolor: isActive ? accent : "transparent",
                          },

                          "&:hover": {
                            bgcolor: isActive ? activeBg : hoverBg,
                            color: accent,
                          },

                          "&.Mui-disabled": {
                            opacity: 1,
                            color: mutedText,
                          },
                        }}
                      >
                        <ListItemIcon
                          sx={{
                            minWidth: collapsed ? 0 : 34,
                            justifyContent: "center",
                            color: isActive ? accent : mutedText,
                            transition: "color .15s ease",
                            "& svg": {
                              fontSize: "1.2rem",
                            },
                          }}
                        >
                          {item.icon}
                        </ListItemIcon>

                        <ListItemText
                          primary={item.title}
                          primaryTypographyProps={{
                            fontSize: "0.86rem",
                            fontWeight: isActive ? 600 : 500,
                            letterSpacing: "-0.005em",
                            color: "inherit",
                          }}
                          sx={{
                            opacity: collapsed ? 0 : 1,
                            width: collapsed ? 0 : "auto",
                            overflow: "hidden",
                            whiteSpace: "nowrap",
                            transition: "opacity .2s, width .25s",
                            m: 0,
                          }}
                        />

                        {hasChildren && !collapsed && (
                          <ExpandMoreIcon
                            sx={{
                              fontSize: "1.05rem",
                              color: mutedText,
                              transform: isExpanded ? "rotate(180deg)" : "rotate(0deg)",
                              transition: "transform .2s",
                            }}
                          />
                        )}
                      </ListItemButton>
                    </Tooltip>
                  </ListItem>

                  {/* Submenu — only meaningful when the sidebar itself is expanded
                      (icon-only mode has no room for a nested list); superadminOnly
                      children are hidden from non-superadmins the same way the
                      in-page Tab is gated on training-ai/page.tsx. */}
                  {hasChildren && !collapsed && (
                    <Collapse in={isExpanded} timeout="auto" unmountOnExit>
                      <List
                        disablePadding
                        sx={{
                          pl: 1,
                          ml: 3,
                          mb: 0.5,
                          borderLeft: `2px solid ${surfaceBorder}`,
                        }}
                      >
                        {item.children!
                          .filter((child) => !child.superadminOnly || isAdmin)
                          .map((child) => {
                            const childActive = child.path.startsWith("/index/training-ai?")
                              ? currentPath === "/index/training-ai" && activeSubTab === child.tabIndex
                              : currentPath === child.path;
                            return (
                              <ListItemButton
                                key={child.title}
                                onClick={() => {
                                  router.push(child.path);
                                  // Same route already mounted — Next.js won't remount
                                  // it for a query-string-only navigation, so the
                                  // page's own mount-effect wouldn't see this click.
                                  // Tell the already-mounted instance directly.
                                  if (currentPath === "/index/training-ai") {
                                    window.dispatchEvent(
                                      new CustomEvent(TRAINING_AI_TAB_EVENT, { detail: child.tabIndex })
                                    );
                                  }
                                  setActiveSubTab(child.tabIndex);
                                }}
                                sx={{
                                  minHeight: 36,
                                  borderRadius: 1.25,
                                  pl: 1.25,
                                  mb: 0.25,
                                  color: childActive ? accent : theme.palette.text.secondary,
                                  bgcolor: childActive ? activeBg : "transparent",
                                  transition: "background-color .15s ease, color .15s ease",
                                  "&:hover": {
                                    bgcolor: childActive ? activeBg : hoverBg,
                                    color: accent,
                                  },
                                }}
                              >
                                <ListItemIcon
                                  sx={{
                                    minWidth: 28,
                                    justifyContent: "center",
                                    color: childActive ? accent : mutedText,
                                    "& svg": { fontSize: "1rem" },
                                  }}
                                >
                                  {child.icon}
                                </ListItemIcon>
                                <ListItemText
                                  primary={child.title}
                                  primaryTypographyProps={{
                                    fontSize: "0.795rem",
                                    fontWeight: childActive ? 600 : 500,
                                    color: "inherit",
                                  }}
                                />
                              </ListItemButton>
                            );
                          })}
                      </List>
                    </Collapse>
                  )}
                </React.Fragment>
              );
            })}
        </List>
      </Box>

      {/* Bottom Account Panel — always visible Box, no click/toggle, no Dialog/Popper */}
      {!isMobile && !expired && (
        <Box
          sx={{
            //m: collapsed ? 1 : 1.5,
            p: collapsed ? 0.1 : 1.5,
            //borderRadius: 2.5,
            border: `1px solid ${surfaceBorder}`,
          }}
        >
          {collapsed ? (
            <Tooltip title={userData ? userData.name : "ยังไม่ได้เข้าสู่ระบบ"} placement="right" arrow>
              <Avatar sx={{ color:'#fff', bgcolor: accent, fontWeight: 700, fontSize: "0.85rem", width: 36, height: 36, mx: "auto" }}>
                {initials}
              </Avatar>
            </Tooltip>
          ) : userData ? (
            <>
              {/* User Info */}
              <Box sx={{ display: "flex", alignItems: "center", mb: 2.25 }}>
                <Avatar sx={{ color:'#fff', bgcolor: accent, fontWeight: 700, width: 40, height: 40 }}>
                  {initials}
                </Avatar>
                <Box sx={{ ml: 1.5 }}>
                  <Typography variant="body2" fontWeight={700} sx={{ lineHeight: 1.3 }}>
                    {userData?.name}
                  </Typography>
                  <Typography variant="caption" sx={{ color: mutedText }}>
                    {userData?.is_system_admin ? "Superadmin" : "User"} · {userData?.employee_id}
                  </Typography>
                </Box>
              </Box>

              {/* Theme Switcher */}
              <Box
                sx={{
                  display: "flex",
                  alignItems: "center",
                  mb: 1.5,
                  p: 1,
                  borderRadius: 1.5,
                  bgcolor: hoverBg,
                }}
              >
                <Typography variant="body2" fontWeight={600} sx={{ flex: 1, fontSize: "0.82rem" }}>
                  Theme
                </Typography>
                <Tooltip title={`Switch to ${darkMode ? "light" : "dark"} mode`}>
                  <Box sx={{ display: "flex", alignItems: "center" }}>
                    <LightModeIcon
                      sx={{
                        color: !darkMode ? "warning.main" : mutedText,
                        fontSize: "1.1rem",
                      }}
                    />
                    <Switch
                      checked={darkMode}
                      onChange={handleThemeToggle}
                      sx={{
                        width: 34,    // หดความกว้างลงมา
                        height: 20,   // หดความสูงลงมาให้จิ๋วพกพาง่าย
                        padding: 0,
                        mx: 0.5,
                        display: "flex",
                        "& .MuiSwitch-switchBase": {
                          padding: 0,
                          margin: "2px", // เว้นระยะขอบปุ่มขาวให้พอดีกับขนาดที่เล็กลง
                          transitionDuration: "300ms",
                          "&.Mui-checked": {
                            transform: "translateX(14px)", // ปรับระยะเลื่อนปุ่มขาวให้พอดีกับความแคบใหม่
                            color: "#fff",
                            "& + .MuiSwitch-track": {
                              backgroundColor: "#00cc44", // สีเขียวสดมากกกก (หรือใช้ #00e676 เขียวสะท้อนแสง)
                              opacity: 1,
                              border: 0,
                            },
                          },
                        },
                        "& .MuiSwitch-thumb": {
                          boxShadow: "none",
                          width: 16,   // ลดขนาดปุ่มวงกลมขาวลงมาให้สมส่วน
                          height: 16,
                          backgroundColor: "#fff",
                        },
                        "& .MuiSwitch-track": {
                          borderRadius: 20 / 2, // คงความมนกลมมนสไตล์เดิมไว้
                          backgroundColor: "#e5e7eb",
                          opacity: 1,
                          transition: "background-color 500ms",
                        },
                      }}
                    />
                    <DarkModeIcon
                      sx={{
                        color: darkMode ? "warning.main" : mutedText,
                        fontSize: "1.1rem",
                      }}
                    />
                  </Box>
                </Tooltip>
              </Box>

              <Box sx={{ mb: 1.5 }}>
                <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5 }}>
                  <Button
                    fullWidth
                    startIcon={<PictureAsPdfIcon sx={{ fontSize: "1.1rem" }} />}
                    sx={{
                      justifyContent: "flex-start",
                      textTransform: "none",
                      color: textColor,
                      fontWeight: 500,
                      fontSize: "0.82rem",
                      borderRadius: 1.5,
                      px: 1.25,
                      "&:hover": { bgcolor: hoverBg },
                    }}
                  >
                    System User Manual
                  </Button>

                  <Button
                    fullWidth
                    startIcon={<InfoIcon sx={{ fontSize: "1.1rem" }} />}
                    onClick={() => router.push("/index/about")}
                    sx={{
                      justifyContent: "flex-start",
                      textTransform: "none",
                      color: textColor,
                      fontWeight: 500,
                      fontSize: "0.82rem",
                      borderRadius: 1.5,
                      px: 1.25,
                      "&:hover": { bgcolor: hoverBg },
                    }}
                  >
                    About us
                  </Button>
                </Box>
              </Box>

              <Divider sx={{ mb: 1.5, borderColor: surfaceBorder }} />

              {/* Logout Button */}
              <Button
                fullWidth
                variant="contained"
                disableElevation
                color="error"
                startIcon={<LogoutIcon sx={{ fontSize: "1.05rem" }} />}
                onClick={() => {
                  handleCloseUserMenu();
                  setMobileOpen(false);
                }}
                sx={{
                  borderRadius: 1.5,
                  textTransform: "none",
                  fontWeight: 700,
                  fontSize: "0.82rem",
                }}
              >
                Logout
              </Button>
            </>
          ) : (
            <Button
              fullWidth
              variant="contained"
              disableElevation
              onClick={() => router.push("/")}
              sx={{
                bgcolor: accent,
                borderRadius: 1.5,
                textTransform: "none",
                fontWeight: 700,
                fontSize: "0.8rem",
              }}
            >
              โปรดเข้าสู่ระบบเพื่อใช้งาน
            </Button>
          )}
        </Box>
      )}

      {/* Expired state */}
      {!isMobile && expired && (
        <Box
          sx={{
            m: collapsed ? 1 : 1.5,
            p: collapsed ? 1 : 1.25,
            display: "flex",
            alignItems: "center",
            justifyContent: collapsed ? "center" : "flex-start",
            gap: 1.25,
            borderRadius: 2,
            border: `1px solid ${surfaceBorder}`,
          }}
        >
          <Avatar sx={{ bgcolor: "grey.400", width: 36, height: 36 }} />
          {!collapsed && (
            <Box sx={{ overflow: "hidden" }}>
              <Typography variant="body2" fontWeight={700} sx={{ lineHeight: 1.3 }} noWrap>
                หมดอายุการใช้งาน
              </Typography>
              <Typography variant="caption" sx={{ color: mutedText }} noWrap>
                โปรดเข้าสู่ระบบอีกครั้ง
              </Typography>
            </Box>
          )}
        </Box>
      )}
    </Box>
  );

  return (
    <>
      <Drawer
        variant={isMobile ? "temporary" : "permanent"}
        open={isMobile ? mobileOpen : true}
        onClose={() => setMobileOpen(false)}
        ModalProps={{ keepMounted: true }}
        sx={{
          display: { xs: "block", md: "none" },
          "& .MuiDrawer-paper": {
            width: currentDrawerWidth,
            transition: "width 0.25s ease",
            overflowX: "hidden",
            border: "none",
          },
        }}
      >
        {drawerContent}
      </Drawer>

      <Drawer
        variant="permanent"
        open
        sx={{
          display: { xs: "none", md: "block" },
          "& .MuiDrawer-paper": {
            width: currentDrawerWidth,
            transition: "width 0.25s ease",
            overflowX: "hidden",
            border: "none",
          },
        }}
      >
        {drawerContent}
      </Drawer>
    </>
  );
};

export default ResponsiveDrawer;
