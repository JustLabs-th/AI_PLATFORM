// hooks/useHealthStream.ts
import { useEffect, useRef, useCallback } from "react";

type HealthData = Record<string, boolean>;
type StatusData = Record<string, string>;

export function useHealthStream(
  projectName: string | null,
  onUpdate: (health: HealthData, status: StatusData) => void
) {
  const esRef      = useRef<EventSource | null>(null);
  const onUpdateRef = useRef(onUpdate);

  // ให้ ref ชี้ไปที่ฟังก์ชันล่าสุดเสมอ (ไม่ต้อง restart SSE เมื่อ callback เปลี่ยน)
  useEffect(() => { onUpdateRef.current = onUpdate; }, [onUpdate]);

  const connect = useCallback((name: string) => {
    // ปิด connection เดิมก่อน
    if (esRef.current) {
      esRef.current.close();
      esRef.current = null;
    }

    const safeName = name.trim().replace(/\s+/g, "_");
    const es = new EventSource(
      `/api/scada-health-stream?project=${encodeURIComponent(safeName)}`
    );
    esRef.current = es;

    es.onmessage = (event) => {
      try {
        const { health, status }: { health: HealthData; status: StatusData } = JSON.parse(event.data);
        onUpdateRef.current(health || {}, status || {});
      } catch (e) {
        console.error("[useHealthStream] parse error", e);
      }
    };

    es.onerror = () => {
      // browser จะ reconnect อัตโนมัติ ไม่ต้องทำอะไร
      console.warn("[useHealthStream] SSE error — browser will reconnect");
    };
  }, []);

  useEffect(() => {
    if (!projectName) {
      esRef.current?.close();
      esRef.current = null;
      return;
    }
    connect(projectName);
    return () => {
      esRef.current?.close();
      esRef.current = null;
    };
  }, [projectName, connect]);
}