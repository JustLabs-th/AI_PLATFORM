"use client";

import { useMemo } from "react";
import { useCameraFrame } from "@/hooks/useCameraFrame";
import { ZoneEditor, type CameraZone } from "./ZoneEditor";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";
import { edgeCameraId } from "@/lib/workflowEditor/measureConfig";
import { edgeLabel } from "@/lib/workflowEdges";

interface CameraConfigProps {
  projectKey: string;
  nodeKey: string;
  config: Record<string, unknown>;
  edges: EdgeWithCameras[];
  /**
   * The workflow's own Edge (one Edge, one workflow). When set, this node can only use that Edge's
   * cameras and the Edge field is read-only. Null only for a workflow made before the rule.
   */
  lockedEdgeId?: string | null;
  onChange: (next: Record<string, unknown>) => void;
}

const asZones = (v: unknown): CameraZone[] => (Array.isArray(v) ? (v as CameraZone[]) : []);

export function CameraConfig({
  projectKey,
  nodeKey,
  config: rawConfig,
  edges,
  lockedEdgeId,
  onChange,
}: CameraConfigProps) {
  const mode = (rawConfig.connection_mode as string) || "edge_camera";
  // Locked: always show and save the workflow's Edge. A camera chosen on some other Edge is not a
  // camera of this one, so it reads as unset (the backend pins the Edge on save as well).
  const config = useMemo<Record<string, unknown>>(() => {
    if (!lockedEdgeId || mode === "direct_rtsp") return rawConfig;
    const strayEdge = Boolean(rawConfig.edge_id) && rawConfig.edge_id !== lockedEdgeId;
    return { ...rawConfig, edge_id: lockedEdgeId, ...(strayEdge ? { camera_key: "" } : {}) };
  }, [rawConfig, lockedEdgeId, mode]);
  const set = (k: string, v: unknown) => onChange({ ...config, [k]: v });
  const zones = asZones(config.zones);
  const selectedEdge = edges.find((e) => e.id === config.edge_id);
  const cameras = (selectedEdge?.cameras ?? []).filter((c) => c.enabled !== false);

  // Resolve the live-preview camera id (its UUID, not the camera_key).
  const liveCameraId = useMemo(() => edgeCameraId(config, edges), [config, edges]);

  // One still frame per camera for drawing; the stream is closed after it.
  const frame = useCameraFrame(projectKey, liveCameraId);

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
            {lockedEdgeId ? (
              <>
                <input
                  type="text"
                  readOnly
                  className="input input-sm"
                  value={edgeLabel(selectedEdge, "Edge of this workflow")}
                />
                <span className="text-[0.7rem] text-base-content/40">
                  This workflow runs on this Edge only.
                </span>
              </>
            ) : (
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
            )}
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
          frame={frame}
          hasLiveCamera={Boolean(liveCameraId)}
          directRtsp={mode === "direct_rtsp"}
          zones={zones}
          onChange={(next) => set("zones", next)}
        />
      </div>
    </div>
  );
}
