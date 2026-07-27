"use client";

import AlertExpired from "../components/Expired/index";
import { usePathname } from "next/navigation";
import React, { useState, useEffect, Suspense } from "react";
import { useFullscreenPage } from "./LayoutFullscreenContext";
import { isLoggingOut, getAccessToken, getStoredUser } from "@/lib/aiAuth";

interface LayoutProps {
  children: React.ReactNode;
  isEditor?: boolean;
  requireSystemAdmin?: boolean;
}

// sidebar/navbar ย้ายไปอยู่ที่ app/index/layout.tsx แล้ว (persistent layout ไม่ remount
// ข้ามหน้า) ที่นี่เหลือแค่เช็ค auth/token expired + ส่ง isEditor ต่อให้ layout ผ่าน
// context เพื่อซ่อน sidebar ตอน editor mode (เช่น training-ai scada editor)
const Layout: React.FC<LayoutProps> = ({ children, isEditor, requireSystemAdmin = false }) => {
  const pathname = usePathname();
  const [isClient, setIsClient] = useState<boolean>(false);
  const [expired, setExpired] = useState<boolean>(false);
  const [checkingToken, setCheckingToken] = useState<boolean>(true);

  useFullscreenPage(!!isEditor);

  useEffect(() => {
    setIsClient(true);
  }, []);

  useEffect(() => {
    if (!isClient) return;

    let cancelled = false;

    const checkToken = async () => {
      // ถ้ากำลัง logout อยู่ ไม่ต้องแสดง expired (ป้องกัน flash) — แต่ flag นี้หมดอายุเองได้
      // (isLoggingOut ดู timestamp) ไม่งั้นถ้ามันค้าง จะบล็อกการตรวจ expired ตลอดไป
      if (isLoggingOut()) {
        setCheckingToken(false);
        return;
      }
      // getAccessToken() refreshes via the (long-lived) refresh token when the
      // access token is expired/near-expiry, instead of just comparing the
      // access token's own short-lived expiry timestamp — a session should
      // only actually be "expired" once the refresh token itself is dead too,
      // not the moment the access token's clock runs out. Previously this
      // read raw localStorage timestamps directly and never attempted a
      // refresh, so an idle tab (no aiFetch calls happening to trigger the
      // reactive refresh path) would show "session expired" far sooner than
      // the session was actually dead.
      const token = await getAccessToken();
      if (cancelled) return;
      setExpired(!token);
      setCheckingToken(false);
    };

    checkToken();
    const intervalId = setInterval(checkToken, 1000);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [isClient, pathname]);

  if (checkingToken) return null;
  if (expired) return <AlertExpired inpage />;
  if (requireSystemAdmin && getStoredUser()?.is_system_admin !== true) {
    return (
      <div style={{ padding: 32, maxWidth: 720 }}>
        <h2 style={{ margin: "0 0 8px" }}>Access denied</h2>
        <p style={{ margin: 0, color: "#64748b" }}>
          This page is available to system administrators only.
        </p>
      </div>
    );
  }

  return <Suspense fallback={<div>Loading...</div>}>{children}</Suspense>;
};

export default Layout;
