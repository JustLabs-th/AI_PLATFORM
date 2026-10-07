"use client";

import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import {
  Background,
  Controls,
  MiniMap,
  Panel,
  ReactFlow,
  SelectionMode,
  type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { ExternalLink, Fullscreen, Hand, Minimize, MousePointer2, Save } from "lucide-react";
import { AdminGuard } from "@/components/auth/AdminGuard";
import { AssetPalette, readPaletteDrag } from "@/components/monitoring/AssetPalette";
import { PropertiesPanel } from "@/components/monitoring/PropertiesPanel";
import { AssetNode } from "@/components/monitoring/nodes/AssetNode";
import { ZoneNode } from "@/components/monitoring/nodes/ZoneNode";
import { PipelineEdge } from "@/components/monitoring/edges/PipelineEdge";
import { HelperLinesOverlay } from "@/components/monitoring/HelperLinesOverlay";
import { useMonitoringDiagram } from "@/hooks/useMonitoringDiagram";
import { useMonitoringFleet } from "@/hooks/useMonitoringFleet";
import { assetCatalog, cameraLiveStatus, type AssetType, type DiagramNode } from "@/lib/monitoringDiagram";
import { parseEdgeResources } from "@/lib/edgeResources";
import { hostKey, hostLiveStatus, hostResources } from "@/lib/hostMetrics";

const nodeTypes = { asset: AssetNode, zone: ZoneNode };
const edgeTypes = { pipeline: PipelineEdge };

export default function ProjectMonitoringPage() {
  const router = useRouter();
  const pageRef = useRef<HTMLDivElement | null>(null);
  const diagram = useMonitoringDiagram();
  const fleet = useMonitoringFleet();
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [reactFlowInstance, setReactFlowInstance] = useState<ReactFlowInstance<DiagramNode> | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; projectKey: string; projectName: string } | null>(
    null
  );

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(document.fullscreenElement === pageRef.current);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  const displayNodes: DiagramNode[] = diagram.nodes
    .map((node) => {
      if (node.type !== "asset") return node;
      const assetType = String(node.data.assetType);
      const resourceId = String(node.data.resourceId || "");
      if (assetType === "edge") {
        const resource = fleet.fleet.find((e) => e.id === resourceId);
        return {
          ...node,
          data: {
            ...node.data,
            liveStatus: resource?.status,
            label: resource ? resource.name : node.data.label,
            // Stale numbers from an offline Edge would read as live; show them only while online.
            resources: resource?.status === "online" ? parseEdgeResources(resource.last_heartbeat_meta) : null,
          },
        };
      }
      if (assetType === "camera") {
        const match = fleet.allCameras.find(({ camera }) => camera.id === resourceId);
        return {
          ...node,
          data: {
            ...node.data,
            liveStatus: cameraLiveStatus(match?.camera, match?.edge.status),
            label: match ? match.camera.camera_key : node.data.label,
          },
        };
      }
      if (node.data.hostKey) {
        const host = fleet.hosts.find((h) => hostKey(h) === node.data.hostKey);
        // No source (not configured / unreachable) is not the same as "this VM is gone".
        const hasSource = fleet.hostsConfigured && !fleet.hostsError;
        const liveStatus = !hasSource ? "no metrics" : host ? hostLiveStatus(host) : "not found";
        return { ...node, data: { ...node.data, liveStatus, resources: hasSource ? hostResources(host) : null } };
      }
      return node;
    })
    .map((node) => ({
      ...node,
      draggable: diagram.mode === "edit",
      selectable: diagram.mode === "edit",
      data: { ...node.data, editorMode: diagram.mode },
    }));

  // V = Select tool, H = Pan tool (Edit mode, not while typing in a field).
  const { mode, setTool } = diagram;
  useEffect(() => {
    if (mode !== "edit") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))) return;
      const key = e.key.toLowerCase();
      if (key === "v") setTool("select");
      else if (key === "h") setTool("pan");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, setTool]);

  const selectedNode = diagram.nodes.find((n) => n.id === diagram.selectedNodeId);
  const selectedEdge = diagram.edges.find((e) => e.id === diagram.selectedEdgeId);

  const handleCanvasDrop = useCallback(
    (event: DragEvent) => {
      event.preventDefault();
      if (!reactFlowInstance || diagram.mode !== "edit") return;
      const itemType = readPaletteDrag(event);
      if (!itemType) return;
      const position = reactFlowInstance.screenToFlowPosition({ x: event.clientX, y: event.clientY });
      if (itemType === "zone") diagram.addZone(position);
      else if (assetCatalog.some((item) => item.type === itemType)) diagram.addAsset(itemType as AssetType, position);
    },
    [reactFlowInstance, diagram]
  );

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await pageRef.current?.requestFullscreen();
    } catch {
      // Fullscreen may be unavailable in this browser/embedding context — non-fatal, just no-op.
    }
  };

  return (
    <AdminGuard>
      <div ref={pageRef} className="relative flex-1 overflow-hidden bg-base-200">
        {!isFullscreen && (
          <div className="absolute inset-x-3 top-3 z-30 flex items-center justify-between gap-3 rounded-box border border-base-300 bg-base-100/95 px-4 py-2 shadow-lg backdrop-blur">
            <div>
              <p className="text-sm font-black">Project &amp; Edge Monitoring &mdash; Big Picture</p>
              <p className="text-[11px] text-base-content/50">
                Draw the factory topology, then map Project, Edge, and Camera resources.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {diagram.savedMessage && <span className="badge badge-success badge-sm">{diagram.savedMessage}</span>}
              <div role="tablist" className="tabs tabs-box tabs-xs">
                <button
                  type="button"
                  role="tab"
                  className={`tab ${diagram.mode === "edit" ? "tab-active" : ""}`}
                  onClick={() => diagram.changeMode("edit")}
                >
                  Edit
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`tab ${diagram.mode === "monitor" ? "tab-active" : ""}`}
                  onClick={() => diagram.changeMode("monitor")}
                >
                  Monitor
                </button>
              </div>
              <button type="button" onClick={() => void toggleFullscreen()} className="btn btn-outline btn-sm">
                {isFullscreen ? <Minimize size={14} /> : <Fullscreen size={14} />}
                {isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
              </button>
              <button type="button" onClick={diagram.save} className="btn btn-primary btn-sm">
                <Save size={14} /> Save Layout
              </button>
            </div>
          </div>
        )}

        <div
          className="pointer-events-none absolute z-[25] flex items-start justify-between gap-3"
          style={{ top: isFullscreen ? 12 : 82, bottom: 12, left: 12, right: 12 }}
        >
          {diagram.mode === "edit" ? (
            <AssetPalette
              onAddAsset={diagram.addAsset}
              onAddZone={() => diagram.addZone()}
              onClear={diagram.clear}
              guidesEnabled={diagram.guidesEnabled}
              onGuidesChange={diagram.setGuidesEnabled}
              snapToGrid={diagram.snapToGrid}
              onSnapToGridChange={diagram.setSnapToGrid}
            />
          ) : (
            <div />
          )}
          {diagram.mode === "edit" && (selectedNode || selectedEdge) && (
            <PropertiesPanel
              node={selectedNode}
              edge={selectedEdge}
              projects={fleet.projects}
              fleet={fleet.fleet}
              allCameras={fleet.allCameras}
              hosts={fleet.hosts}
              hostsConfigured={fleet.hostsConfigured}
              hostsError={fleet.hostsError}
              onUpdateNode={diagram.updateSelectedNode}
              onMapProject={diagram.mapProject}
              onUpdateEdge={diagram.updateSelectedEdge}
              onReverseEdge={diagram.reverseSelectedEdge}
            />
          )}
        </div>

        {fleet.loading && (
          <div className="absolute inset-0 z-40 grid place-items-center bg-base-300/40">
            <span className="loading loading-spinner loading-lg text-primary" />
          </div>
        )}
        {fleet.error && (
          <div role="alert" className="alert alert-error absolute top-20 left-1/2 z-40 -translate-x-1/2">
            <span className="text-sm">{fleet.error}</span>
          </div>
        )}

        <div
          className="absolute inset-0"
          style={{
            paddingTop: isFullscreen ? 0 : 70,
            paddingLeft: diagram.mode === "edit" ? 225 : 0,
            paddingRight: diagram.mode === "edit" && (selectedNode || selectedEdge) ? 315 : 0,
          }}
        >
          <ReactFlow
            nodes={displayNodes}
            edges={diagram.edges}
            onNodesChange={(changes) => diagram.mode === "edit" && diagram.onNodesChange(changes)}
            onEdgesChange={(changes) => diagram.mode === "edit" && diagram.onEdgesChange(changes)}
            onConnect={diagram.onConnect}
            onInit={setReactFlowInstance}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }}
            onDrop={handleCanvasDrop}
            onSelectionChange={({ nodes: selNodes, edges: selEdges }) =>
              diagram.onSelectionChange(selNodes as DiagramNode[], selEdges)
            }
            selectionOnDrag={diagram.mode === "edit" && diagram.tool === "select"}
            selectionMode={SelectionMode.Full}
            panOnDrag={diagram.mode === "edit" && diagram.tool === "select" ? [1, 2] : true}
            onNodeContextMenu={(event, node) => {
              if (node.type !== "asset" || node.data.assetType !== "edge") return;
              const mapped = fleet.fleet.find((e) => e.id === node.data.resourceId);
              if (!mapped?.project_key) return;
              event.preventDefault();
              setContextMenu({
                x: event.clientX + 2,
                y: event.clientY - 6,
                projectKey: mapped.project_key,
                projectName: mapped.project_name || "Project",
              });
            }}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            nodesDraggable={diagram.mode === "edit"}
            nodesConnectable={diagram.mode === "edit"}
            elementsSelectable={diagram.mode === "edit"}
            deleteKeyCode={diagram.mode === "edit" ? ["Backspace", "Delete"] : null}
            snapToGrid={diagram.mode === "edit" && diagram.snapToGrid}
            snapGrid={[14, 14]}
            minZoom={0.05}
            maxZoom={2}
            fitView
            fitViewOptions={{ padding: 0.15 }}
            defaultEdgeOptions={{ type: "smoothstep" }}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="var(--color-base-300)" gap={28} />
            {diagram.mode === "edit" && <HelperLinesOverlay lines={diagram.helperLines} />}
            {diagram.mode === "edit" && (
              <Panel position="top-center">
                <div className="flex items-center gap-2 rounded-box border border-base-300 bg-base-100/95 p-1 shadow-md">
                  <div className="join">
                    <button
                      type="button"
                      onClick={() => diagram.setTool("select")}
                      className={`btn btn-sm join-item ${diagram.tool === "select" ? "btn-primary" : "btn-ghost"}`}
                      title="Select (V) — drag on empty canvas to box-select, then drag any selected node to move the group"
                      aria-pressed={diagram.tool === "select"}
                    >
                      <MousePointer2 size={14} /> Select
                    </button>
                    <button
                      type="button"
                      onClick={() => diagram.setTool("pan")}
                      className={`btn btn-sm join-item ${diagram.tool === "pan" ? "btn-primary" : "btn-ghost"}`}
                      title="Pan (H) — drag to move the view"
                      aria-pressed={diagram.tool === "pan"}
                    >
                      <Hand size={14} /> Pan
                    </button>
                  </div>
                  {diagram.selectedCount > 1 && (
                    <span className="badge badge-primary badge-sm mr-1">{diagram.selectedCount} selected</span>
                  )}
                </div>
              </Panel>
            )}
            <Controls />
            <MiniMap pannable zoomable nodeColor={(node) => (node.type === "zone" ? "var(--color-info)" : "var(--color-neutral)")} />
            <div className="absolute right-3 bottom-3 z-[5] pointer-events-none">
              <span className={`badge ${diagram.mode === "edit" ? "badge-primary" : "badge-success"}`}>
                {diagram.mode === "edit" ? "EDIT MODE" : "LIVE MONITOR"}
              </span>
            </div>
          </ReactFlow>
        </div>

        {isFullscreen && (
          <button
            type="button"
            aria-label="Exit fullscreen"
            onClick={() => void toggleFullscreen()}
            className="btn btn-primary btn-circle absolute right-4 bottom-4 z-[35]"
          >
            <Minimize size={18} />
          </button>
        )}

        {contextMenu && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setContextMenu(null)} />
            <ul
              className="menu menu-sm absolute z-50 w-56 rounded-box border border-base-300 bg-base-100 p-1 shadow-lg"
              style={{ top: contextMenu.y, left: contextMenu.x }}
            >
              <li>
                <button
                  type="button"
                  onClick={() => {
                    router.push(`/projects/${encodeURIComponent(contextMenu.projectKey)}`);
                    setContextMenu(null);
                  }}
                >
                  <ExternalLink size={13} /> Go to {contextMenu.projectName}
                </button>
              </li>
            </ul>
          </>
        )}
      </div>
    </AdminGuard>
  );
}
