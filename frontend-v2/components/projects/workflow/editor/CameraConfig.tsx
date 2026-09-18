"use client";

import { useEffect, useMemo } from "react";
import { useCameraLivePreview } from "@/hooks/useCameraLivePreview";
import { ZoneEditor, type CameraZone } from "./ZoneEditor";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";

interface CameraConfigProps {
  projectKey: string;
  nodeKey: string;
  config: Record<string, unknown>;
  edges: EdgeWithCameras[];
  onChange: (next: Record<string, unknown>) => void;
}

const asZones = (v: unknown): CameraZone[] => (Array.isArray(v) ? (v as CameraZone[]) : []);

export function CameraConfig({ projectKey, nodeKey, config, edges, onChange }: CameraConfigProps) {
  const mode = (config.connection_mode as string) || "edge_camera";
  const set = (k: string, v: unknown) => onChange({ ...config, [k]: v });
  const zones = asZones(config.zones);
  const selectedEdge = edges.find((e) => e.id === config.edge_id);
  const cameras = (selectedEdge?.cameras ?? []).filter((c) => c.enabled !== false);

  // Resolve the live-preview camera id (its UUID, not the camera_key).
  const liveCameraId = useMemo(() => {
    if (mode !== "edge_camera" || !config.camera_key) return "";
    return cameras.find((c) => c.camera_key === config.camera_key)?.id ?? "";
  }, [mode, config.camera_key, cameras]);

  const { previewState, previewError, mediaStream, startLive, stopLive } =
    useCameraLivePreview(projectKey);

  useEffect(() => {
    // microtask-deferred (startLive setStates synchronously) — house pattern.
    Promise.resolve().then(() => {
      if (liveCameraId) void startLive(liveCameraId);
      else void stopLive("idle");
    });
  }, [liveCameraId, startLive, stopLive]);

  useEffect(
    () => () => {
      void stopLive("idle");
    },
    [stopLive]
  );

  const cameraLabel =
    (config.camera_key as string) || (config.rtsp_url as string) || nodeKey;

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-xs text-base-content/60">Connection mode</span>
        <select
          className="select select-sm"
          value={mode}
          onChange={(e) => set("connection_mode", e.target.value)}
        >
          <option value="edge_camera">Edge Camera (heartbeat binding)</option>
          <option value="direct_rtsp">Direct RTSP stream</option>
        </select>
      </label>

      {mode === "direct_rtsp" ? (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-base-content/60">
              RTSP URL <span className="text-error">*</span>
            </span>
            <input
              type="text"
              className="input input-sm font-mono"
              placeholder="rtsp://host:554/stream  or  ${CAMERA_URL}"
              value={String(config.rtsp_url ?? "")}
              onChange={(e) => set("rtsp_url", e.target.value)}
            />
            <span className="text-[0.7rem] text-base-content/40">
              Plaintext credentials are rejected on save — use{" "}
              <span className="font-mono">${"{CAMERA_USER}"}:${"{CAMERA_PASSWORD}"}</span> bindings.
            </span>
          </label>
        </>
      ) : (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-base-content/60">
              Edge device <span className="text-error">*</span>
            </span>
            <select
              className="select select-sm"
              value={String(config.edge_id ?? "")}
              onChange={(e) => onChange({ ...config, edge_id: e.target.value, camera_key: "" })}
            >
              <option value="">Select an Edge…</option>
              {edges.map((edge) => (
                <option key={edge.id} value={edge.id}>
                  {edge.name || edge.edge_key} · {edge.status || "offline"}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-base-content/60">
              Camera key <span className="text-error">*</span>
            </span>
            <select
              className="select select-sm"
              value={String(config.camera_key ?? "")}
              onChange={(e) => set("camera_key", e.target.value)}
              disabled={!config.edge_id}
            >
              <option value="">
                {!config.edge_id
                  ? "Select an Edge first"
                  : cameras.length === 0
                    ? "No cameras reported by this Edge"
                    : "Select a camera…"}
              </option>
              {cameras.map((c) => (
                <option key={c.id} value={c.camera_key}>
                  {c.camera_key}
                  {c.name ? ` (${c.name})` : ""} · {c.status || "unknown"}
                </option>
              ))}
            </select>
          </label>
        </>
      )}

      <div className="grid grid-cols-3 gap-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-base-content/60">Transport</span>
          <select
            className="select select-sm"
            value={String(config.transport ?? "tcp")}
            onChange={(e) => set("transport", e.target.value)}
          >
            <option value="tcp">tcp</option>
            <option value="udp">udp</option>
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-base-content/60">FPS</span>
          <input
            type="number"
            min={1}
            max={60}
            className="input input-sm"
            value={Number(config.fps ?? 10)}
            onChange={(e) => set("fps", Math.max(1, Math.min(60, Number(e.target.value) || 10)))}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-base-content/60">Reconnect (s)</span>
          <input
            type="number"
            min={0}
            max={300}
            className="input input-sm"
            value={Number(config.reconnect_delay_sec ?? 3)}
            onChange={(e) => set("reconnect_delay_sec", Math.max(0, Number(e.target.value) || 0))}
          />
        </label>
      </div>

      <div className="rounded-box border border-base-300 p-3">
        <ZoneEditor
          cameraLabel={cameraLabel}
          mediaStream={mediaStream}
          previewState={previewState}
          previewError={previewError}
          hasLiveCamera={Boolean(liveCameraId)}
          directRtsp={mode === "direct_rtsp"}
          onRetry={() => liveCameraId && void startLive(liveCameraId)}
          zones={zones}
          onChange={(next) => set("zones", next)}
        />
      </div>
    </div>
  );
}
