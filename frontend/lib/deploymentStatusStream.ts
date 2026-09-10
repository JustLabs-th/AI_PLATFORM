"use client";

import { AI_API_BASE, getStreamTicket } from "@/lib/aiAuth";

export type DeploymentStatusEvent =
  | { type: "progress"; status: string; progress: number; message: string; timestamp?: string }
  | { type: "complete"; status: string; progress: number; timestamp?: string }
  | { type: "failed"; status: string; error: string; timestamp?: string };

// Mirrors lib/jobProgressStream.ts's subscribeToJobProgress exactly, pointed
// at the deployment status stream instead of the training job stream. Unlike
// a training job, a deployment isn't inherently one-shot — the backend closes
// the socket once the deployment reaches a running/deployed state or fails,
// but nothing stops the caller from reconnecting later to check on it again.
export function subscribeToDeploymentStatus(
  deploymentId: string,
  onEvent: (event: DeploymentStatusEvent) => void,
  onConnectionChange?: (connected: boolean) => void
): () => void {
  let socket: WebSocket | null = null;
  let cancelled = false;
  let terminal = false;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let retryAttempt = 0;

  const connect = async () => {
    const path = `/v1/deployments/${encodeURIComponent(deploymentId)}/stream`;
    const ticket = await getStreamTicket(path);
    if (cancelled || !ticket) return;
    const base = AI_API_BASE.replace(/^https:/, "wss:").replace(/^http:/, "ws:");
    const url = `${base}${path}?ticket=${encodeURIComponent(ticket)}`;
    socket = new WebSocket(url);
    socket.onopen = () => {
      retryAttempt = 0;
      onConnectionChange?.(true);
    };
    socket.onmessage = (message) => {
      try {
        const event = JSON.parse(String(message.data)) as DeploymentStatusEvent;
        if (
          event.type === "progress" ||
          event.type === "complete" ||
          event.type === "failed"
        ) {
          terminal = event.type === "failed" || event.type === "complete" ||
            (event.type === "progress" && (event.status === "running" || event.status === "deployed"));
          onEvent(event);
        }
      } catch {
        // Ignore malformed/non-JSON frames.
      }
    };
    socket.onerror = () => onConnectionChange?.(false);
    socket.onclose = () => {
      onConnectionChange?.(false);
      if (!cancelled && !terminal) {
        const delay = Math.min(1000 * 2 ** retryAttempt++, 10000);
        retryTimer = setTimeout(() => void connect(), delay);
      }
    };
  };

  void connect();

  return () => {
    cancelled = true;
    if (retryTimer) clearTimeout(retryTimer);
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
    socket = null;
  };
}
