"use client";

import { Cpu, MoreVertical, Video } from "lucide-react";
import { decodeHeartbeatMeta, type EdgeWithCameras } from "@/lib/projectEdgesApi";

function heartbeatText(iso?: string | null): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

const CAMERA_OK = ["ok", "online", "connected", "streaming"];

interface HeartbeatResources {
  cpu_percent?: number;
  ram_used_bytes?: number;
  ram_total_bytes?: number;
  gpu_percent?: number;
  temperature_c?: number;
}
interface ToolHealth {
  kind?: string;
  tool_key?: string;
  status?: string;
}

export function EdgeCard({ edge, onProperties }: { edge: EdgeWithCameras; onProperties: () => void }) {
  const online = edge.status?.toLowerCase() === "online";
  const meta = decodeHeartbeatMeta(edge.last_heartbeat_meta);
  const resources = (meta.resources ?? {}) as HeartbeatResources;
  const toolHealth = (Array.isArray(meta.tool_health) ? meta.tool_health : []) as ToolHealth[];
  const hostname = typeof meta.hostname === "string" ? meta.hostname : undefined;
  const ramPercent = resources.ram_total_bytes
    ? Math.round(((resources.ram_used_bytes ?? 0) * 100) / resources.ram_total_bytes)
    : null;

  const chip = (text: string) => (
    <span key={text} className="badge badge-ghost badge-sm font-mono">
      {text}
    </span>
  );

  return (
    <div className="flex flex-col rounded-box border border-base-300 bg-base-100 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Cpu size={16} className={online ? "text-success" : "text-base-content/30"} />
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{edge.name}</p>
            <p className="truncate font-mono text-xs text-base-content/45">{edge.edge_key}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span className={`badge badge-sm ${online ? "badge-success" : "badge-ghost"}`}>
            {online ? "Online" : edge.status || "Offline"}
          </span>
          <button
            type="button"
            onClick={onProperties}
            aria-label={`Properties for ${edge.name}`}
            className="btn btn-ghost btn-square btn-xs"
          >
            <MoreVertical size={14} />
          </button>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1">
        {chip(edge.device_type || "computer_runtime")}
        {edge.app_version && chip(`Agent ${edge.app_version}`)}
      </div>

      <p className="mt-2 text-xs text-base-content/50">
        {edge.platform && <span className="block">{edge.platform}</span>}
        Last heartbeat: {heartbeatText(edge.last_heartbeat_at)}
        {hostname && <span className="block">Host: {hostname}</span>}
      </p>

      <div className="mt-2 flex flex-wrap gap-1">
        {Number.isFinite(resources.cpu_percent) && chip(`CPU ${Math.round(resources.cpu_percent!)}%`)}
        {ramPercent !== null && chip(`RAM ${ramPercent}%`)}
        {Number.isFinite(resources.gpu_percent) && chip(`GPU ${Math.round(resources.gpu_percent!)}%`)}
        {Number.isFinite(resources.temperature_c) &&
          resources.temperature_c! > 0 &&
          chip(`${Math.round(resources.temperature_c!)}°C`)}
      </div>

      {toolHealth.length > 0 && (
        <div className="mt-3 border-t border-base-300 pt-2">
          <p className="text-xs font-semibold">Integrations</p>
          <ul className="mt-1 flex flex-col gap-1">
            {toolHealth.map((t) => (
              <li key={`${t.kind}:${t.tool_key}`} className="flex items-center justify-between gap-2">
                <span className="truncate font-mono text-xs text-base-content/60">
                  {String(t.kind).toUpperCase()} · {t.tool_key}
                </span>
                <span
                  className={`badge badge-xs ${
                    t.status === "healthy" ? "badge-success" : "badge-error"
                  }`}
                >
                  {t.status || "unknown"}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-3 border-t border-base-300 pt-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold">
          <Video size={13} className="text-base-content/50" />
          Cameras {edge.cameras ? `(${edge.cameras.length})` : ""}
        </p>
        {!edge.cameras ? (
          <p className="mt-1 text-xs text-base-content/35">Camera status unavailable</p>
        ) : edge.cameras.length === 0 ? (
          <p className="mt-1 text-xs text-base-content/50">No cameras reported</p>
        ) : (
          <ul className="mt-1 flex flex-col gap-1">
            {edge.cameras.map((cam) => {
              const status = (cam.status || "unknown").toLowerCase();
              const camOnline = cam.enabled && CAMERA_OK.includes(status);
              return (
                <li key={cam.id} className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-xs" title={cam.camera_key}>
                    {cam.camera_key}
                  </span>
                  <span
                    className={`badge badge-xs ${
                      camOnline ? "badge-success" : status === "unknown" ? "badge-ghost" : "badge-error"
                    }`}
                  >
                    {!cam.enabled ? "Disabled" : status}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
