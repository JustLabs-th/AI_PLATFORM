// lib/workerLogRelay.ts
//
// Mirrors `docker logs -f` from the GPU worker straight to the browser's
// Training Console — literally the same raw text an SSH session watching
// the container would see, not derived from the AI Service API's job
// status (which only ever retains the *latest* progress line, dropping
// everything reported between poll ticks — see training.tsx's polling
// effect for that separate, lossy mechanism). This bypasses that
// limitation entirely by tailing the container directly over SSH from our
// own long-running Node process and fanning each line out over Socket.IO.
//
// One shared SSH connection/exec stream for the whole server (not one per
// browser tab) — every subscribed socket just joins the same room.
import type { Server as SocketIOServer, Socket } from "socket.io";
import { Client as SSHClient } from "ssh2";

const WORKER_HOST = process.env.WORKER_LOG_SSH_HOST || "";
const WORKER_USER = process.env.WORKER_LOG_SSH_USER || "";
const WORKER_PASSWORD = process.env.WORKER_LOG_SSH_PASSWORD || "";
// docker-compose service name — stable across container recreation, unlike
// the random container ID (which has already changed at least once this
// project's lifetime).
const WORKER_CONTAINER = "worker-python-worker-1";
const ROOM = "worker-log";

const RECONNECT_DELAY_MS = 5000;

export function attachWorkerLogRelay(io: SocketIOServer) {
  let subscriberCount = 0;
  let conn: SSHClient | null = null;
  let reconnectTimer: NodeJS.Timeout | null = null;
  const stopped = false;

  const broadcast = (event: string, payload: unknown) => {
    io.to(ROOM).emit(event, payload);
  };

  function scheduleReconnect() {
    if (stopped || reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (subscriberCount > 0) connect();
    }, RECONNECT_DELAY_MS);
  }

  function connect() {
    if (conn) return;
    const client = new SSHClient();
    conn = client;

    client.on("ready", () => {
      broadcast("worker-log-status", { connected: true });
      client.exec(`docker logs -f --tail 200 ${WORKER_CONTAINER}`, (err, stream) => {
        if (err) {
          broadcast("worker-log-line", `[relay error] ${err.message}`);
          client.end();
          return;
        }
        stream.on("data", (data: Buffer) => {
          const text = data.toString("utf-8");
          for (const line of text.split(/\r?\n/)) {
            if (line.length > 0) broadcast("worker-log-line", line);
          }
        });
        stream.stderr.on("data", (data: Buffer) => {
          const text = data.toString("utf-8");
          for (const line of text.split(/\r?\n/)) {
            if (line.length > 0) broadcast("worker-log-line", line);
          }
        });
        // A stream 'error' event with no listener throws synchronously and
        // crashes the whole Node process (EventEmitter default behavior) —
        // this is exactly what took the dev server down the first time
        // this was deployed: ending the SSH connection (conn.end() below,
        // called once the last subscriber disconnects) while this exec
        // stream was still active raised an error here with nothing
        // listening for it.
        stream.on("error", () => {
          // swallow — client.on("close") below handles reconnect/backoff
        });
        stream.stderr.on("error", () => {});
        stream.on("close", () => {
          client.end();
        });
      });
    });

    client.on("error", (err) => {
      broadcast("worker-log-status", { connected: false, error: err.message });
    });

    client.on("close", () => {
      conn = null;
      broadcast("worker-log-status", { connected: false });
      if (subscriberCount > 0) scheduleReconnect();
    });

    client.connect({
      host: WORKER_HOST,
      username: WORKER_USER,
      password: WORKER_PASSWORD,
      readyTimeout: 15000,
      keepaliveInterval: 15000,
    });
  }

  function disconnectIfIdle() {
    if (subscriberCount > 0) return;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (conn) {
      conn.end();
      conn = null;
    }
  }

  const subscribedSocketIds = new Set<string>();

  io.on("connection", (socket: Socket) => {
    socket.on("WATCH_WORKER_LOG", () => {
      if (subscribedSocketIds.has(socket.id)) return; // already watching — don't double-count
      socket.join(ROOM);
      subscribedSocketIds.add(socket.id);
      subscriberCount += 1;
      if (!conn) connect();
    });

    socket.on("UNWATCH_WORKER_LOG", () => {
      if (!subscribedSocketIds.delete(socket.id)) return;
      socket.leave(ROOM);
      subscriberCount = Math.max(0, subscriberCount - 1);
      disconnectIfIdle();
    });

    socket.on("disconnect", () => {
      if (!subscribedSocketIds.delete(socket.id)) return;
      subscriberCount = Math.max(0, subscriberCount - 1);
      disconnectIfIdle();
    });
  });
}
