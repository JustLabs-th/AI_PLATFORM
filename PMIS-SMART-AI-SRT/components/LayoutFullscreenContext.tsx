"use client";

import React, { createContext, useContext, useState, useCallback, useEffect } from "react";

// ให้เพจลูก (เช่น training-ai editor mode) สั่ง persistent layout (app/index/layout.tsx)
// ให้ซ่อน sidebar/padding ได้ โดยไม่ต้อง remount sidebar เอง — กัน animation expand/collapse
// เล่นซ้ำทุกครั้งที่เปลี่ยนหน้า (เพราะ sidebar เดิม remount ใหม่ทุกครั้งที่ ProtectedRoute
// ถูกสร้างใหม่ต่อเพจ)

interface Ctx {
  forceFullscreen: boolean;
  setForceFullscreen: (v: boolean) => void;
  // Separate from forceFullscreen on purpose: forceFullscreen also hides the
  // sidebar entirely, but a page like scada-ai wants the sidebar toggleable
  // (via ESC) while STILL keeping the content edge-to-edge with zero padding
  // either way — otherwise the "px/py" spacing IndexShell adds for normal
  // pages leaves a gap around the canvas the moment the sidebar reappears.
  noPadding: boolean;
  setNoPadding: (v: boolean) => void;
}

const LayoutFullscreenContext = createContext<Ctx>({
  forceFullscreen: false,
  setForceFullscreen: () => {},
  noPadding: false,
  setNoPadding: () => {},
});

export const LayoutFullscreenProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [forceFullscreen, setForceFullscreen] = useState(false);
  const [noPadding, setNoPadding] = useState(false);
  return (
    <LayoutFullscreenContext.Provider value={{ forceFullscreen, setForceFullscreen, noPadding, setNoPadding }}>
      {children}
    </LayoutFullscreenContext.Provider>
  );
};

export const useLayoutFullscreen = () => useContext(LayoutFullscreenContext);

// helper สำหรับเพจที่ต้องการ toggle fullscreen (ซ่อน sidebar) ตาม state ของตัวเอง —
// reset กลับเป็น false อัตโนมัติตอน unmount กันค้างไปเพจถัดไป
export function useFullscreenPage(active: boolean) {
  const { setForceFullscreen } = useLayoutFullscreen();

  useEffect(() => {
    setForceFullscreen(active);
  }, [active, setForceFullscreen]);

  useEffect(() => {
    return () => setForceFullscreen(false);
  }, [setForceFullscreen]);
}

// helper สำหรับเพจที่ต้องการ "เนื้อหาชิดขอบเสมอ" ไม่ว่า sidebar จะโชว์อยู่หรือไม่
// (ต่างจาก useFullscreenPage ที่ผูกกับการซ่อน/โชว์ sidebar โดยตรง)
export function useNoPaddingPage(active: boolean) {
  const { setNoPadding } = useLayoutFullscreen();

  useEffect(() => {
    setNoPadding(active);
  }, [active, setNoPadding]);

  useEffect(() => {
    return () => setNoPadding(false);
  }, [setNoPadding]);
}
