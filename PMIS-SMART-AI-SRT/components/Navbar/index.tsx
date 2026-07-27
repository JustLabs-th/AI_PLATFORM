"use client";
import * as React from "react";
import { clearSession, getAccessToken, markLoggingOut } from "@/lib/aiAuth";
import AppBar from "@mui/material/AppBar";
import Box from "@mui/material/Box";
import Toolbar from "@mui/material/Toolbar";
import IconButton from "@mui/material/IconButton";
import MenuIcon from "@mui/icons-material/Menu";
import Avatar from "@mui/material/Avatar";
import Tooltip from "@mui/material/Tooltip";
import Switch from "@mui/material/Switch";
import Dialog from "@mui/material/Dialog";
import DialogContent from "@mui/material/DialogContent";
import Button from "@mui/material/Button";
import Typography from "@mui/material/Typography";
import Divider from "@mui/material/Divider";
import { useTheme } from "@mui/material/styles";
import { useRouter } from "next/navigation";
import LightModeIcon from "@mui/icons-material/LightMode";
import DarkModeIcon from "@mui/icons-material/DarkMode";
import LogoutIcon from "@mui/icons-material/Logout";
import ContrastIcon from "@mui/icons-material/Contrast";
import { deepOrange } from "@mui/material/colors";
import PictureAsPdfIcon from "@mui/icons-material/PictureAsPdf";
import InfoIcon from "@mui/icons-material/Info";

interface ResponsiveAppBarProps {
  setMobileOpen?: (value: boolean) => void;
}

const ResponsiveAppBar: React.FC<ResponsiveAppBarProps> = ({
  setMobileOpen,
}) => {
  const theme = useTheme();
  const router = useRouter();

  const [darkMode, setDarkMode] = React.useState(false);
  const [avatarDialogOpen, setAvatarDialogOpen] = React.useState(false);
  const [userData, setUserData] = React.useState<any>(null);
  const textColor = theme.palette.mode === "dark" ? "#fff" : "#000";
  const [expired, setExpired] = React.useState<boolean>(false);

  React.useEffect(() => {
    let cancelled = false;
    let timeoutId: NodeJS.Timeout;

    const checkToken = async () => {
      if (cancelled) return;
      const token = await getAccessToken();
      
      if (!token) {
        setExpired(true);
        return;
      }
      
      setExpired(false);
      const expiresStr = localStorage.getItem("userTokenExpires");
      if (expiresStr) {
        // REFRESH_SKEW_MS in aiAuth is 30,000. 
        // We calculate time until the token needs a refresh and wait for that moment, 
        // capping the maximum wait to 1 minute to ensure the UI stays responsive.
        const timeToRefresh = Number(expiresStr) - 30000 - Date.now();
        const waitTime = Math.max(1000, Math.min(timeToRefresh, 60000));
        timeoutId = setTimeout(checkToken, waitTime);
      } else {
        timeoutId = setTimeout(checkToken, 30000); // Fallback
      }
    };

    checkToken();
    
    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, []);

  // Load userData and theme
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
    }
  }, []);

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

  const handleAvatarClick = () => {
    setAvatarDialogOpen(true);
  };

  const handleCloseDialog = () => {
    setAvatarDialogOpen(false);
  };

  const handleLogout = () => {
    markLoggingOut();
    const refreshToken = localStorage.getItem("userRefreshToken");
    if (refreshToken) {
      fetch(`${process.env.NEXT_PUBLIC_AI_API_BASE_URL || "https://192.168.89.15/api/ai"}/v1/auth/logout`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refresh_token: refreshToken }),
      }).catch(() => {});
    }
    clearSession();
    setAvatarDialogOpen(false);
    router.push("/");
  };

  // Compute initials safely
  const initials = React.useMemo(() => {
    if (!userData?.name) return "U";
    const parts = userData.name.trim().split(" ");
    return parts.map((word: any) => word[0]).join("");
  }, [userData]);

  return (
    <>
      <AppBar
        position="fixed"
        elevation={0}
        color="transparent"
        sx={{
          backgroundColor:
            theme.palette.mode === "light"
              ? "rgba(255,255,255,0.7)"
              : "rgba(0,0,0,0.7)",
          backdropFilter: "blur(8px)",
          boxShadow: "none",
          borderBottom: `1px solid ${theme.palette.divider}`,
        }}
      >
        <Toolbar sx={{ justifyContent: "space-between", px: { xs: 1, sm: 1 } }}>
          <Box sx={{ display: "flex", alignItems: "center", flex: 1 }}>
            <IconButton
              color="inherit"
              edge="start"
              onClick={() => setMobileOpen && setMobileOpen(true)}
              sx={{ mr: 1, display: { md: "none" } }}
            >
              <MenuIcon />
            </IconButton>
          </Box>

          {expired ? (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Box
                sx={{
                  display: "flex",
                  flexDirection: "column",
                  lineHeight: 1,
                  minWidth: 120,
                }}
              >
                <Typography variant="body1" fontWeight="bold">
                  หมดอายุการใช้งาน
                </Typography>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ textAlign: "right" }}
                >
                  โปรดเข้าสู่ระบบอีกครั้ง
                </Typography>
              </Box>

              {/* Avatar */}
              <Tooltip title="Open user menu">
                <IconButton sx={{ p: 0 }} onClick={handleAvatarClick}>
                  <Avatar alt="User"></Avatar>
                </IconButton>
              </Tooltip>
            </Box>
          ) : (
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Box
                sx={{
                  display: "flex",
                  flexDirection: "column",
                  lineHeight: 1,
                  minWidth: 120,
                }}
              >
                <Typography variant="body1" fontWeight="bold">
                  {userData?.name || "User"}
                </Typography>
                <Typography
                  variant="caption"
                  color="text.secondary"
                  sx={{ textAlign: "right" }}
                >
                  {userData?.is_system_admin ? "Superadmin" : "User"} · {userData?.employee_id}
                </Typography>
              </Box>

              {/* Avatar */}
              <Tooltip title="Open user menu">
                <IconButton sx={{ p: 0 }} onClick={handleAvatarClick}>
                  <Avatar
                    alt="User"
                    sx={{ bgcolor: deepOrange[500], fontWeight: "bold" }}
                  >
                    {initials}
                  </Avatar>
                </IconButton>
              </Tooltip>
            </Box>
          )}
        </Toolbar>
      </AppBar>

      {/* Avatar Dialog */}
      <Dialog
        open={avatarDialogOpen && !expired}
        onClose={handleCloseDialog}
        PaperProps={{
          sx: {
            position: "fixed",
            top: 60,
            right: 2,
            margin: 0,
            borderRadius: 2,
            minWidth: 280,
            maxWidth: 320,
          },
        }}
        BackdropProps={{
          sx: { backgroundColor: "rgba(0,0,0,0.1)" },
        }}
      >
        <DialogContent sx={{ p: 2 }}>
          {/* User Info */}
          <Box sx={{ display: "flex", alignItems: "center", mb: 2 }}>
            <Avatar sx={{ bgcolor: deepOrange[500], fontWeight: "bold" }}>
              {initials}
            </Avatar>
            <Box sx={{ ml: 1.5 }}>
              <Typography variant="body1" fontWeight="bold" sx={{ mb: -0.5 }}>
                {userData?.name || "User"}
              </Typography>
              <Typography variant="caption" color="text.secondary">
                {userData?.is_system_admin ? "Superadmin" : "User"} · {userData?.employee_id}
              </Typography>
            </Box>
          </Box>

          {/* Theme Switcher */}
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              mb: 2,
              p: 1,
              borderRadius: 1,
              "&:hover": { bgcolor: "action.hover" },
            }}
          >
            <ContrastIcon sx={{ mr: 1.5, color: "text.secondary" }} />
            <Typography variant="body2" sx={{ flex: 1 }}>
              Theme
            </Typography>
            <Tooltip title={`Switch to ${darkMode ? "light" : "dark"} mode`}>
              <Box sx={{ display: "flex", alignItems: "center" }}>
                <LightModeIcon
                  sx={{
                    color: !darkMode ? "warning.main" : "text.secondary",
                    fontSize: "1rem",
                  }}
                />
                <Switch
                  checked={darkMode}
                  onChange={handleThemeToggle}
                  size="small"
                  sx={{
                    mx: 0.5,
                    "& .MuiSwitch-switchBase.Mui-checked": {
                      color: "success.main",
                    },
                    "& .MuiSwitch-switchBase.Mui-checked + .MuiSwitch-track": {
                      backgroundColor: "success.main",
                    },
                  }}
                />
                <DarkModeIcon
                  sx={{
                    color: darkMode ? "warning.main" : "text.secondary",
                    fontSize: "1rem",
                  }}
                />
              </Box>
            </Tooltip>
          </Box>
          <Box sx={{ mb: 2 }}>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
              <Button
                fullWidth
                variant="outlined"
                startIcon={<PictureAsPdfIcon />}
                onClick={() => {
                  console.log("Navigate to PDF Files");
                  setAvatarDialogOpen(false);
                }}
                color="primary"
                sx={{
                  justifyContent: "flex-start",
                  textTransform: "none",
                  color: textColor, // <-- dynamic text color
                }}
              >
                คู่มือการใช้งานระบบ
              </Button>

              <Button
                fullWidth
                variant="outlined"
                startIcon={<InfoIcon />}
                onClick={() => {
                  router.push("/index/about");
                }}
                color="primary"
                sx={{
                  justifyContent: "flex-start",
                  textTransform: "none",
                  color: textColor, // <-- dynamic text color
                }}
              >
                เกี่ยวกับเรา
              </Button>
            </Box>
          </Box>
          {/* Logout Button */}
          <Button
            fullWidth
            variant="contained"
            color="error"
            startIcon={<LogoutIcon />}
            onClick={handleLogout}
            sx={{
              borderRadius: 2,
              textTransform: "none",
              fontWeight: "bold",
              py: 1,
            }}
          >
            Logout
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
};

export default ResponsiveAppBar;
