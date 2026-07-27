// hooks/useWorkerLogStream.ts
"use client";

// Mirrors `docker logs -f` from the GPU worker straight into the browser —
// see lib/workerLogRelay.ts (server-side) for why: the AI Service API's job
// status endpoint only ever retains the *latest* progress line (every
// report() call overwrites it), so polling that endpoint necessarily drops
// almost everything reported between poll ticks. This connects to our own
// server's Socket.IO relay instead, which tails the container directly over
// SSH and re-broadcasts every line as it happens — no polling, no loss.
import { useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

export function useWorkerLogStream(active: boolean) {
  const [lines, setLines] = useState<string[]>([]);
  const [connected, setConnected] = useState(false);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    if (!active) return;

    const socketUrl = process.env.NEXT_PUBLIC_HOST_SOCKET;
    const socket = io(socketUrl, {
      path: "/api/socket",
      transports: ["polling", "websocket"],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 5000,
      timeout: 20000,
      autoConnect: true,
      forceNew: true,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      socket.emit("WATCH_WORKER_LOG");
    });

    socket.on("worker-log-status", (payload: { connected: boolean; error?: string }) => {
      setConnected(payload.connected);
      if (payload.error) setLines((prev) => [...prev, `[relay] ${payload.error}`]);
    });

    socket.on("worker-log-line", (line: string) => {
      setLines((prev) => [...prev, line]);
    });

    socket.on("disconnect", () => setConnected(false));

    return () => {
      socket.emit("UNWATCH_WORKER_LOG");
      socket.disconnect();
      socketRef.current = null;
    };
  }, [active]);

  const clear = () => setLines([]);

  return { lines, connected, clear };
}
