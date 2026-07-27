"use client";

import React, { useState, useEffect } from "react";
import Box from "@mui/material/Box";
import CssBaseline from "@mui/material/CssBaseline";
import { useTheme } from "@mui/material/styles";
import useMediaQuery from "@mui/material/useMediaQuery";
import Fade from "@mui/material/Fade";
import ResponsiveAppBar from "@/components/Navbar/index";
import TemporaryDrawer from "@/components/Slidebar/index";
import { LayoutFullscreenProvider, useLayoutFullscreen } from "@/components/LayoutFullscreenContext";

// เพจ /index/* เดิมแต่ละหน้าห่อ <ProtectedRoute> ของตัวเอง ทำให้ sidebar ถูก mount ใหม่
// ทุกครั้งที่เปลี่ยนหน้า → state "collapsed" reset กลับ default แล้วค่อย sync จาก
// localStorage ทีหลัง เห็นเป็น animation expand/collapse เล่นซ้ำทุกครั้งที่กดเมนู
// ย้าย sidebar/navbar มาไว้ที่ layout นี้แทน (persist ข้ามการเปลี่ยนหน้าใน /index/* ตาม
// ธรรมชาติของ Next.js nested layout) เพื่อให้ sidebar นิ่ง ไม่เล่น animation ซ้ำอีก

const drawerWidth = 280;

function IndexShell({ children }: { children: React.ReactNode }) {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isClient, setIsClient] = useState(false);
  const [isDrawerCollapsed, setIsDrawerCollapsed] = useState(false);
  const { forceFullscreen, noPadding } = useLayoutFullscreen();

  useEffect(() => {
    setIsClient(true);
  }, []);

  const collapsedDrawerWidth = 72;
  const handleCollapseChange = (collapsed: boolean) => setIsDrawerCollapsed(collapsed);
  const getCurrentDrawerWidth = () =>
    isMobile ? 0 : isDrawerCollapsed ? collapsedDrawerWidth : drawerWidth;

  // ซ่อน sidebar ก็ต่อเมื่อเพจลูกสั่งผ่าน context เท่านั้น (เช่น scada-ai เริ่มด้วยซ่อน
  // แล้วให้ผู้ใช้กด ESC เพื่อสลับกลับมาได้เอง, training-ai editor mode) — ไม่ผูกกับ
  // pathname ตรงๆ ในนี้ เพื่อให้เพจนั้นๆ คุม toggle กลับมาได้เองแบบ deterministic
  const isFullscreen = forceFullscreen;

  return (
    <Box sx={{ display: "flex", minHeight: "100vh" }}>
      <CssBaseline />
      {!isFullscreen && isMobile && <ResponsiveAppBar setMobileOpen={setMobileOpen} />}
      {!isFullscreen && (
        <TemporaryDrawer
          drawerWidth={drawerWidth}
          mobileOpen={mobileOpen}
          setMobileOpen={setMobileOpen}
          isMobile={isMobile}
          onCollapseChange={handleCollapseChange}
        />
      )}

      <Box
        component="main"
        sx={{
          flexGrow: 1,
          display: "flex",
          flexDirection: "column",
          mt: !isFullscreen && isMobile ? "64px" : "",
          ml: {
            xs: 0,
            md: isClient && !isMobile && !isFullscreen ? `${getCurrentDrawerWidth()}px` : 0,
          },
          px: isFullscreen || noPadding ? 0 : { xs: 1, sm: 2, md: 3 },
          py: isFullscreen || noPadding ? 0 : 2,
          minHeight: "calc(100vh - 64px)",
        }}
      >
        <Fade in={true}>
          <Box sx={{ flex: 1, width: "100%", overflowX: "auto" }}>
            {children}
          </Box>
        </Fade>
      </Box>
    </Box>
  );
}

export default function IndexLayout({ children }: { children: React.ReactNode }) {
  return (
    <LayoutFullscreenProvider>
      <IndexShell>{children}</IndexShell>
    </LayoutFullscreenProvider>
  );
}
