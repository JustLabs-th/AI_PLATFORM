"use client";

import { AI_API_BASE, getStreamTicket } from "@/lib/aiAuth";

export type JobProgressEvent =
  | { type: "progress"; progress: number; message: string; metrics?: Record<string, unknown> }
  | { type: "complete"; status: "completed"; progress: number }
  | { type: "failed"; status: "failed"; error: string };

export function subscribeToJobProgress(
  jobId: string,
  onEvent: (event: JobProgressEvent) => void,
  onConnectionChange?: (connected: boolean) => void
): () => void {
  let socket: WebSocket | null = null;
  let cancelled = false;

  const path = `/v1/jobs/${encodeURIComponent(jobId)}/stream`;
  void getStreamTicket(path).then((ticket) => {
    if (cancelled || !ticket) return;
    const base = AI_API_BASE.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
    const url = `${base}${path}?ticket=${encodeURIComponent(ticket)}`;
    socket = new WebSocket(url);
    socket.onopen = () => onConnectionChange?.(true);
    socket.onmessage = (message) => {
      try {
        const event = JSON.parse(String(message.data)) as JobProgressEvent;
        if (
          event.type === "progress" ||
          event.type === "complete" ||
          event.type === "failed"
        ) {
          onEvent(event);
        }
      } catch {
        // Ignore malformed/non-JSON frames; REST polling remains the fallback.
      }
    };
    socket.onerror = () => onConnectionChange?.(false);
    socket.onclose = () => onConnectionChange?.(false);
  });

  return () => {
    cancelled = true;
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
    socket = null;
  };
}
