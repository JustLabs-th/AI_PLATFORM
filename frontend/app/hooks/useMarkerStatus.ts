import { useState, useEffect, useRef } from "react";

// Cache ข้าม component instance
const statusCache = new Map<string, { online: boolean | null; ts: number }>();
const CACHE_TTL = 20 * 1000; // 20 วินาที

export function useMarkerStatus(
  projectName: string,
  ipAddress?: string,       // ถ้ามี → ใช้ /api/ip-health (node-level)
  intervalMs = 20 * 1000,
) {
  // cacheKey แยกตาม ip ถ้ามี
  const cacheKey = ipAddress ? `${projectName}::${ipAddress}` : projectName;

  const [online, setOnline] = useState<boolean | null>(() => {
    const cached = statusCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < CACHE_TTL) return cached.online;
    return null;
  });
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!projectName) return;

    const check = async () => {
      try {
        let url: string;
        if (ipAddress) {
          // ตรวจ node เฉพาะตาม IP
          url = `/api/ip-health?project=${encodeURIComponent(projectName)}&ip=${encodeURIComponent(ipAddress)}`;
        } else {
          // ตรวจ project-level (มี node ไหน online บ้าง)
          url = `/api/marker-health?project=${encodeURIComponent(projectName)}`;
        }
        const res   = await fetch(url);
        const data  = await res.json();
        const value = data.online ?? null;
        statusCache.set(cacheKey, { online: value, ts: Date.now() });
        setOnline(value);
      } catch {
        setOnline(null);
      }
    };

    const cached  = statusCache.get(cacheKey);
    const isFresh = cached && Date.now() - cached.ts < CACHE_TTL;
    if (!isFresh) check();

    timerRef.current = setInterval(check, intervalMs);
    return () => {
      if (timerRef.current !== null) clearInterval(timerRef.current);
    };
  }, [projectName, ipAddress, cacheKey, intervalMs]);

  return online;
}
