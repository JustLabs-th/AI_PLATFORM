"use client";

import type { Edge } from "@xyflow/react";
import type { RegistryEdge } from "@/lib/edgeRegistryApi";
import type { DiagramNode } from "@/lib/monitoringDiagram";
import type { HostMetrics } from "@/lib/hostsApi";
import type { Worker } from "@/lib/workersApi";
import { hostKey, hostOptionLabel } from "@/lib/hostMetrics";

interface PropertiesPanelProps {
  node?: DiagramNode;
  edge?: Edge;
  projects: [string, string][];
  fleet: RegistryEdge[];
  allCameras: { camera: NonNullable<RegistryEdge["cameras"]>[number]; edge: RegistryEdge }[];
  hosts: HostMetrics[];
  workers: Worker[];
  hostsConfigured: boolean;
  hostsError: string;
  onUpdateNode: (patch: Record<string, unknown>) => void;
  onMapProject: (projectId: string, projectName: string) => void;
  onUpdateEdge: (patch: Partial<Edge>, dataPatch?: Record<string, unknown>) => void;
  onReverseEdge: () => void;
}

/** Node/edge inspector for the monitoring diagram — swaps content based on which one (if any) is selected. */
export function PropertiesPanel({
  node,
  edge,
  projects,
  fleet,
  allCameras,
  hosts,
  workers,
  hostsConfigured,
  hostsError,
  onUpdateNode,
  onMapProject,
  onUpdateEdge,
  onReverseEdge,
}: PropertiesPanelProps) {
  return (
    <div className="pointer-events-auto flex w-72 flex-col gap-3 overflow-y-auto rounded-box border border-base-300 bg-base-100/95 p-4 shadow-lg backdrop-blur">
      <div>
        <p className="text-sm font-bold">Properties &amp; Mapping</p>
        <p className="font-mono text-[10px] text-base-content/40">{node?.id || edge?.id}</p>
      </div>

      {node && (
        <div className="flex flex-col gap-3">
          <label className="input input-sm w-full">
            <span className="label">Display name</span>
            <input
              type="text"
              value={String(node.data.label || "")}
              onChange={(e) => onUpdateNode({ label: e.target.value })}
            />
          </label>

          {node.type === "asset" && node.data.assetType === "custom" && (
            <label className="input input-sm w-full">
              <span className="label">Type</span>
              <input
                type="text"
                value={String(node.data.typeName || "")}
                placeholder="Custom"
                maxLength={30}
                onChange={(e) => onUpdateNode({ typeName: e.target.value })}
              />
            </label>
          )}

          <fieldset className="fieldset">
            <legend className="fieldset-legend">Project</legend>
            <select
              value={String(node.data.projectId || "")}
              onChange={(e) => {
                const name = projects.find(([id]) => id === e.target.value)?.[1] || "";
                onMapProject(e.target.value, name);
              }}
              className="select select-sm w-full"
            >
              <option value="">Not mapped</option>
              {projects.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </fieldset>

          {node.type === "asset" && node.data.assetType === "edge" && (
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Map Edge</legend>
              <select
                value={String(node.data.resourceId || "")}
                onChange={(e) => onUpdateNode({ resourceId: e.target.value })}
                className="select select-sm w-full"
              >
                <option value="">Not mapped</option>
                {fleet
                  .filter((e) => !node.data.projectId || e.project_id === node.data.projectId)
                  .map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.project_name} &middot; {e.name}
                    </option>
                  ))}
              </select>
            </fieldset>
          )}

          {node.type === "asset" && node.data.assetType === "camera" && (
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Map Camera</legend>
              <select
                value={String(node.data.resourceId || "")}
                onChange={(e) => onUpdateNode({ resourceId: e.target.value })}
                className="select select-sm w-full"
              >
                <option value="">Not mapped</option>
                {allCameras
                  .filter(({ edge: e }) => !node.data.projectId || e.project_id === node.data.projectId)
                  .map(({ edge: e, camera }) => (
                    <option key={camera.id} value={camera.id}>
                      {e.name} &middot; {camera.camera_key}
                    </option>
                  ))}
              </select>
            </fieldset>
          )}

          {node.type === "asset" && node.data.assetType === "worker" && (
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Map GPU worker</legend>
              <select
                value={String(node.data.resourceId || "")}
                onChange={(e) => onUpdateNode({ resourceId: e.target.value })}
                className="select select-sm w-full"
              >
                <option value="">Not mapped</option>
                {workers.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.worker_key} ({w.worker_type})
                  </option>
                ))}
              </select>
            </fieldset>
          )}

          {node.type === "asset" &&
            !["edge", "camera", "worker"].includes(String(node.data.assetType)) && (
            <fieldset className="fieldset">
              <legend className="fieldset-legend">Map host (Proxmox)</legend>
              {hostsError ? (
                <p className="text-xs text-error">{hostsError}</p>
              ) : !hostsConfigured ? (
                <p className="text-xs text-base-content/50">Host metrics are not configured on the server.</p>
              ) : (
                <select
                  value={String(node.data.hostKey || "")}
                  onChange={(e) => onUpdateNode({ hostKey: e.target.value })}
                  className="select select-sm w-full"
                >
                  <option value="">Not mapped</option>
                  {hosts.map((h) => (
                    <option key={hostKey(h)} value={hostKey(h)}>
                      {hostOptionLabel(h)}
                    </option>
                  ))}
                </select>
              )}
            </fieldset>
          )}

          {node.type === "zone" && (
            <>
              <label className="input input-sm w-full">
                <span className="label">Zone color</span>
                <input
                  type="color"
                  value={String(node.data.zoneColor || "#0891b2")}
                  onChange={(e) => onUpdateNode({ zoneColor: e.target.value })}
                />
              </label>
              <div role="alert" className="alert alert-info alert-soft text-xs">
                Resize this panel and place related infrastructure inside it. Mapping the panel
                identifies which Project the zone represents.
              </div>
            </>
          )}
        </div>
      )}

      {edge && (
        <div className="flex flex-col gap-3">
          <label className="input input-sm w-full">
            <span className="label">Flow name</span>
            <input type="text" value={String(edge.label || "")} onChange={(e) => onUpdateEdge({ label: e.target.value })} />
          </label>

          <fieldset className="fieldset">
            <legend className="fieldset-legend">Protocol</legend>
            <select
              value={String(edge.data?.protocol || "ethernet")}
              onChange={(e) => onUpdateEdge({}, { protocol: e.target.value })}
              className="select select-sm w-full"
            >
              <option value="ethernet">Ethernet</option>
              <option value="tcp_ip">TCP/IP</option>
              <option value="mqtt">MQTT</option>
              <option value="rtsp">RTSP</option>
              <option value="http">HTTP / HTTPS</option>
              <option value="modbus_tcp">Modbus TCP</option>
              <option value="opc_ua">OPC UA</option>
              <option value="power">Power</option>
              <option value="custom">Custom</option>
            </select>
          </fieldset>

          <fieldset className="fieldset">
            <legend className="fieldset-legend">Data type</legend>
            <select
              value={String(edge.data?.dataType || "telemetry")}
              onChange={(e) => onUpdateEdge({}, { dataType: e.target.value })}
              className="select select-sm w-full"
            >
              <option value="video">Video Stream</option>
              <option value="telemetry">Telemetry</option>
              <option value="command">Command / Control</option>
              <option value="event">Event / Alarm</option>
              <option value="file">File / Model</option>
              <option value="power">Electrical Power</option>
              <option value="custom">Custom Data</option>
            </select>
          </fieldset>

          <fieldset className="fieldset">
            <legend className="fieldset-legend">Line style</legend>
            <select
              value={String(edge.data?.lineStyle || "smoothstep")}
              onChange={(e) => onUpdateEdge({ type: "pipeline" }, { lineStyle: e.target.value })}
              className="select select-sm w-full"
            >
              <option value="smoothstep">Smooth Step</option>
              <option value="step">Step</option>
              <option value="straight">Straight</option>
              <option value="default">Bezier</option>
            </select>
          </fieldset>

          <fieldset className="fieldset">
            <legend className="fieldset-legend">Line pattern</legend>
            <select
              value={String(edge.data?.linePattern || "solid")}
              onChange={(e) => onUpdateEdge({ type: "pipeline" }, { linePattern: e.target.value })}
              className="select select-sm w-full"
            >
              <option value="solid">Solid</option>
              <option value="dashed">Dashed</option>
              <option value="dotted">Dotted</option>
              <option value="dash_dot">Dash-Dot</option>
            </select>
          </fieldset>

          <fieldset className="fieldset">
            <legend className="fieldset-legend">Flow animation</legend>
            <select
              value={String(edge.data?.animationType || "flow")}
              onChange={(e) => onUpdateEdge({ type: "pipeline", animated: false }, { animationType: e.target.value })}
              className="select select-sm w-full"
            >
              <option value="static">No Data Flow</option>
              <option value="slow">Slow Packets</option>
              <option value="flow">Normal Packets</option>
              <option value="fast_flow">Fast Packets</option>
              <option value="reverse">Reverse Packets</option>
              <option value="bidirectional">Bidirectional Packets</option>
              <option value="burst">Burst / High Traffic</option>
            </select>
          </fieldset>

          <label className="input input-sm w-full">
            <span className="label">Pipeline color</span>
            <input
              type="color"
              value={String(edge.style?.stroke || "#60a5fa")}
              onChange={(e) => onUpdateEdge({ style: { ...edge.style, stroke: e.target.value, strokeWidth: 2 } })}
            />
          </label>

          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={edge.data?.showLabel !== false}
              onChange={(e) => onUpdateEdge({ type: "pipeline" }, { showLabel: e.target.checked })}
              className="toggle toggle-primary toggle-sm"
            />
            Show pipeline label
          </label>

          <button type="button" onClick={onReverseEdge} className="btn btn-outline btn-sm">
            Reverse Source &harr; Target
          </button>

          <div role="alert" className="alert alert-info alert-soft text-xs">
            Direction follows Source &rarr; Target. Animated particles show the configured
            data-flow direction.
          </div>
        </div>
      )}
    </div>
  );
}
