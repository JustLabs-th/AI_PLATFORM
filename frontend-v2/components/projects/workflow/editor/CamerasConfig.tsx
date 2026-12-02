"use client";

import { useMemo, useState } from "react";
import { Pentagon, Trash2 } from "lucide-react";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";
import {
  assignNodeKeys,
  mergeEdgeCameras,
  readCamerasConfig,
  toCamerasConfig,
  type CameraRow,
  type CamerasSettings,
} from "@/lib/workflowEditor/cameras";
import type { JsonMap } from "@/lib/workflowEditor/types";
import { CameraZonesModal } from "./CameraZonesModal";
import type { CameraZone } from "./ZoneEditor";

interface CamerasConfigProps {
  projectKey: string;
  config: JsonMap;
  edges: EdgeWithCameras[];
  /** The workflow's own Edge; its cameras are the rows. Null when the workflow has none. */
  workflowEdgeId: string | null;
  /** Tool keys other nodes of the workflow already use, so a camera never takes one of them. */
  reservedKeys: string[];
  onChange: (next: JsonMap) => void;
}

const STATUS_BADGE: Record<string, string> = {
  streaming: "badge-success",
  connected: "badge-success",
};

/**
 * One node for all of the Edge's cameras (ADR 012). The settings apply to every camera; each camera is
 * switched on or off and has its own zones, drawn in a modal opened from its row.
 */
export function CamerasConfig({ projectKey, config, edges, workflowEdgeId, reservedKeys, onChange }: CamerasConfigProps) {
  const [zonesFor, setZonesFor] = useState<string | null>(null);
  const edge = edges.find((e) => e.id === workflowEdgeId);
  const { settings, cameras } = useMemo(() => readCamerasConfig(config), [config]);
  const rows = useMemo(() => mergeEdgeCameras(cameras, edge?.cameras ?? []), [cameras, edge]);

  if (!workflowEdgeId) {
    return (
      <p role="alert" className="rounded-box border border-warning/40 bg-warning/10 p-3 text-xs">
        This workflow has no Edge yet, so there are no cameras to list. Choose its Edge from the Workflows list
        (pencil), then come back.
      </p>
    );
  }

  const save = (nextSettings: CamerasSettings, nextRows: CameraRow[]) =>
    onChange(toCamerasConfig(nextSettings, assignNodeKeys(nextRows, reservedKeys)));
  const setSetting = <K extends keyof CamerasSettings>(key: K, value: CamerasSettings[K]) =>
    save({ ...settings, [key]: value }, rows);
  const patchRow = (cameraKey: string, patch: Partial<CameraRow>) =>
    save(settings, rows.map((row) => (row.camera_key === cameraKey ? { ...row, ...patch } : row)));

  const enabledCount = rows.filter((r) => r.enabled).length;
  const zonesRow = rows.find((r) => r.camera_key === zonesFor) ?? null;

  return (
    <div className="flex flex-col gap-3">
      <div className="rounded-box border border-base-300 p-3">
        <p className="mb-2 text-xs font-semibold">
          Camera settings <span className="font-normal text-base-content/50">· apply to every camera</span>
        </p>
        <div className="grid grid-cols-3 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-base-content/60">Transport</span>
            <select
              className="select select-sm"
              value={settings.transport}
              onChange={(e) => setSetting("transport", e.target.value === "udp" ? "udp" : "tcp")}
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
              value={settings.fps}
              onChange={(e) => setSetting("fps", Math.max(1, Math.min(60, Math.round(Number(e.target.value)) || 10)))}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-base-content/60">Reconnect (s)</span>
            <input
              type="number"
              min={0}
              max={300}
              className="input input-sm"
              value={settings.reconnect_delay_sec}
              onChange={(e) => setSetting("reconnect_delay_sec", Math.max(0, Math.min(300, Math.round(Number(e.target.value)) || 0)))}
            />
          </label>
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-box border border-dashed border-base-300 p-6 text-center text-xs text-base-content/50">
          The Edge has not reported any camera yet. They appear here once it does.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-box border border-base-300">
          <table className="table table-sm">
            <thead>
              <tr>
                <th className="w-8" />
                <th>Camera</th>
                <th>Name in logic</th>
                <th>Zones</th>
                <th>Status</th>
                <th className="w-28" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const zoneCount = row.zones?.length ?? 0;
                return (
                  <tr key={row.camera_key}>
                    <td>
                      <input
                        type="checkbox"
                        className="checkbox checkbox-sm"
                        checked={row.enabled}
                        onChange={(e) => patchRow(row.camera_key, { enabled: e.target.checked })}
                        aria-label={`Use ${row.camera_key}`}
                      />
                    </td>
                    <td>
                      <span className="font-mono text-xs">{row.camera_key}</span>
                      {row.name && <span className="ml-2 text-xs text-base-content/50">{row.name}</span>}
                    </td>
                    <td className="font-mono text-xs text-base-content/60">{row.node_key ?? "—"}</td>
                    <td>
                      {!row.enabled ? (
                        <span className="text-base-content/30">—</span>
                      ) : zoneCount > 0 ? (
                        <span className="badge badge-ghost badge-sm">
                          {zoneCount} zone{zoneCount === 1 ? "" : "s"}
                        </span>
                      ) : (
                        <span className="badge badge-warning badge-soft badge-sm">none</span>
                      )}
                    </td>
                    <td>
                      {row.onEdge ? (
                        <span className={`badge badge-sm ${STATUS_BADGE[row.status] ?? "badge-warning badge-soft"}`}>
                          {row.status}
                        </span>
                      ) : (
                        <span className="badge badge-error badge-soft badge-sm" title="The Edge no longer reports this camera">
                          not on Edge
                        </span>
                      )}
                    </td>
                    <td className="text-right">
                      <div className="flex justify-end gap-1">
                        <button
                          type="button"
                          className="btn btn-ghost btn-xs"
                          disabled={!row.enabled}
                          onClick={() => setZonesFor(row.camera_key)}
                        >
                          <Pentagon size={12} /> Zones
                        </button>
                        {!row.onEdge && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-xs btn-square text-error"
                            title="Remove this camera from the node"
                            aria-label={`Remove ${row.camera_key}`}
                            onClick={() =>
                              save(
                                settings,
                                rows.filter((r) => r.camera_key !== row.camera_key)
                              )
                            }
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-xs text-base-content/50">
        {enabledCount} of {rows.length} on. Cameras come from the Edge; a new one appears switched off. The name in
        logic is given when a camera is first switched on and does not change. Switching a camera on or off makes the
        Edge rebuild its model engine the next time you deploy.
      </p>

      <CameraZonesModal
        projectKey={projectKey}
        camera={zonesRow}
        onClose={() => setZonesFor(null)}
        onSave={(cameraKey, zones: CameraZone[]) => patchRow(cameraKey, { zones })}
      />
    </div>
  );
}
