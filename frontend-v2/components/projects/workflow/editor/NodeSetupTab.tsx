"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, ChevronDown, ChevronRight, Plus, Save, Trash2 } from "lucide-react";
import { GenericConfig } from "./GenericConfig";
import { CameraConfig } from "./CameraConfig";
import { CamerasConfig } from "./CamerasConfig";
import { ConvertCamerasDialog } from "./ConvertCamerasDialog";
import {
  planCameraConversion,
  planDuplicateCameraCleanup,
  type CameraConversion,
} from "@/lib/workflowEditor/convertCameras";
import { EventConfig } from "./EventConfig";
import { HttpConfig } from "./HttpConfig";
import { MeasureConfig } from "./MeasureConfig";
import { ModelConfig } from "./ModelConfig";
import { toolIcon } from "./toolIcon";
import type { FlowData, FlowNode, ToolManifest } from "@/lib/workflowEditor/types";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";

interface NodeSetupTabProps {
  projectKey: string;
  tools: ToolManifest[];
  nodes: FlowNode<FlowData>[];
  edges: EdgeWithCameras[];
  /** The workflow's own Edge: Camera nodes are locked to it. Null only for a legacy workflow. */
  workflowEdgeId: string | null;
  onAddNode: (tool: ToolManifest) => void;
  onUpdateConfig: (nodeId: string, config: Record<string, unknown>) => void;
  onRemoveNode: (nodeId: string) => void;
  /** Replaces the whole node list in one undoable step. */
  onReplaceNodes: (nodes: FlowNode<FlowData>[]) => void;
  /** Nodes whose config differs from the saved draft. */
  unsavedNodeIds: Set<string>;
  /** Backend validation messages for the saved draft, per node id. */
  nodeErrors: Record<string, string[]>;
  /** Whether nodeErrors reflects a completed validation of the saved draft. */
  validated: boolean;
  savingNodeId: string | null;
  onSaveNode: (nodeId: string) => Promise<boolean>;
}

type NodeStatus = "unsaved" | "invalid" | "ok" | "unknown";

function NodeStatusIcon({ status, errors }: { status: NodeStatus; errors: string[] }) {
  switch (status) {
    case "unsaved":
      return <span className="h-2 w-2 shrink-0 rounded-full bg-warning" title="Unsaved changes" />;
    case "invalid":
      return <AlertCircle size={13} className="shrink-0 text-error" aria-label={errors.join("; ")} />;
    case "ok":
      return <CheckCircle2 size={13} className="shrink-0 text-success" aria-label="Saved and valid" />;
    default:
      return null;
  }
}

export function NodeSetupTab({
  projectKey,
  tools,
  nodes,
  edges,
  workflowEdgeId,
  onAddNode,
  onUpdateConfig,
  onRemoveNode,
  onReplaceNodes,
  unsavedNodeIds,
  nodeErrors,
  validated,
  savingNodeId,
  onSaveNode,
}: NodeSetupTabProps) {
  const toolNodes = nodes.filter((n) => n.data.kind === "tool");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  // One Edge, one workflow: a workflow with an Edge lists its cameras in one Cameras node (ADR 012), so
  // the single Camera node is offered only while there is no Edge; there is never more than one Cameras node.
  const hasCamerasNode = toolNodes.some((n) => n.data.toolType === "cameras");
  // A workflow with an Edge that still lists its cameras as separate Camera nodes can convert them (ADR 012).
  const plainCameraCount = toolNodes.filter((n) => n.data.toolType === "camera").length;
  const [conversion, setConversion] = useState<CameraConversion | null>(null);
  // Camera nodes that only repeat a camera the Cameras node already lists (left by an interrupted conversion).
  const cleanup = planDuplicateCameraCleanup(nodes);
  const addable = tools.filter((tool) => {
    if (tool.type === "camera") return !workflowEdgeId;
    if (tool.type === "cameras") return Boolean(workflowEdgeId);
    return true;
  });

  // Open the first node once nodes have loaded (they arrive after mount).
  const autoExpanded = useRef(false);
  useEffect(() => {
    if (!autoExpanded.current && toolNodes.length > 0) {
      autoExpanded.current = true;
      Promise.resolve().then(() => setExpandedId(toolNodes[0].id));
    }
  }, [toolNodes]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <p className="text-xs text-base-content/55">
          Configure each node. Nothing is required — leave a node unconfigured if this automation
          doesn&apos;t need it.
        </p>
        <div className="flex flex-wrap gap-1.5">
          {addable.map((tool) => (
            <button
              key={tool.type}
              type="button"
              onClick={() => onAddNode(tool)}
              disabled={tool.type === "cameras" && hasCamerasNode}
              title={tool.type === "cameras" && hasCamerasNode ? "This workflow already has a Cameras node" : undefined}
              className="btn btn-outline btn-xs gap-1.5"
            >
              <Plus size={12} />
              <span className="text-base-content/60">{toolIcon(tool.type)}</span>
              {tool.display_name || tool.name || tool.type}
            </button>
          ))}
        </div>
      </div>

      {workflowEdgeId && plainCameraCount > 0 && !hasCamerasNode && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-box border border-base-300 bg-base-200/40 px-3 py-2">
          <span className="text-xs text-base-content/70">
            This workflow lists its cameras as {plainCameraCount} separate Camera node{plainCameraCount === 1 ? "" : "s"}.
            One Cameras node keeps them together and follows the Edge&apos;s camera list.
          </span>
          <button
            type="button"
            className="btn btn-outline btn-xs"
            onClick={() => setConversion(planCameraConversion(nodes, workflowEdgeId))}
          >
            Convert to a Cameras node…
          </button>
        </div>
      )}
      {hasCamerasNode && cleanup.duplicates.length > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-box border border-warning/40 bg-warning/10 px-3 py-2">
          <span className="text-xs">
            {cleanup.duplicates.length} Camera node{cleanup.duplicates.length === 1 ? "" : "s"} (
            {cleanup.duplicates.map((n) => String(n.data.nodeKey)).join(", ")}) repeat cameras the Cameras node already
            lists, so each camera counts twice. The Cameras node is kept, its zones included.
          </span>
          <button type="button" className="btn btn-warning btn-xs" onClick={() => onReplaceNodes(cleanup.nodes)}>
            Remove {cleanup.duplicates.length} duplicate{cleanup.duplicates.length === 1 ? "" : "s"}
          </button>
        </div>
      )}
      <ConvertCamerasDialog
        plan={conversion}
        onClose={() => setConversion(null)}
        onConfirm={() => {
          if (conversion && conversion.blockers.length === 0) {
            onReplaceNodes(conversion.nodes);
            setExpandedId(conversion.nodes.find((n) => n.data.toolType === "cameras")?.id ?? null);
          }
          setConversion(null);
        }}
      />

      {toolNodes.length === 0 ? (
        <p className="rounded-box border border-dashed border-base-300 p-8 text-center text-sm text-base-content/40">
          No nodes yet — add one to get started.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {toolNodes.map((node) => {
            const open = expandedId === node.id;
            const config = (node.data.config as Record<string, unknown>) ?? {};
            const tool = tools.find((t) => t.type === node.data.toolType);
            const unsaved = unsavedNodeIds.has(node.id);
            const errors = nodeErrors[node.id] ?? [];
            const status: NodeStatus = unsaved
              ? "unsaved"
              : errors.length > 0
                ? "invalid"
                : validated
                  ? "ok"
                  : "unknown";
            const savingThis = savingNodeId === node.id;
            return (
              <li key={node.id} className="rounded-box border border-base-300 bg-base-100">
                <div
                  className="flex cursor-pointer items-center gap-2 px-3 py-2.5"
                  onClick={() => setExpandedId(open ? null : node.id)}
                >
                  {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <span className="text-base-content/60">{toolIcon(node.data.toolType)}</span>
                  <NodeStatusIcon status={status} errors={errors} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {String(node.data.label)}
                  </span>
                  <span className="shrink-0 font-mono text-xs text-base-content/40">
                    {String(node.data.nodeKey)}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveNode(node.id);
                    }}
                    aria-label={`Remove ${String(node.data.label)}`}
                    className="btn btn-ghost btn-square btn-xs shrink-0 text-base-content/40 hover:text-error"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
                {open && (
                  <div className="border-t border-base-300 p-3">
                    {node.data.toolType === "cameras" ? (
                      <CamerasConfig
                        projectKey={projectKey}
                        config={config}
                        edges={edges}
                        workflowEdgeId={workflowEdgeId}
                        reservedKeys={toolNodes
                          .filter((n) => n.id !== node.id)
                          .map((n) => String(n.data.nodeKey ?? ""))
                          .filter(Boolean)}
                        onChange={(next) => onUpdateConfig(node.id, next)}
                      />
                    ) : node.data.toolType === "camera" ? (
                      <CameraConfig
                        projectKey={projectKey}
                        nodeKey={String(node.data.nodeKey ?? node.id)}
                        config={config}
                        edges={edges}
                        lockedEdgeId={workflowEdgeId}
                        onChange={(next) => onUpdateConfig(node.id, next)}
                      />
                    ) : node.data.toolType === "http" ? (
                      <HttpConfig config={config} onChange={(next) => onUpdateConfig(node.id, next)} />
                    ) : node.data.toolType === "event" ? (
                      <EventConfig config={config} onChange={(next) => onUpdateConfig(node.id, next)} />
                    ) : node.data.toolType === "model" ? (
                      <ModelConfig
                        projectKey={projectKey}
                        nodeKey={String(node.data.nodeKey ?? node.id)}
                        nodes={nodes}
                        config={config}
                        onChange={(next) => onUpdateConfig(node.id, next)}
                      />
                    ) : node.data.toolType === "measure" ? (
                      <MeasureConfig
                        projectKey={projectKey}
                        nodeKey={String(node.data.nodeKey ?? node.id)}
                        nodes={nodes}
                        edges={edges}
                        workflowEdgeId={workflowEdgeId}
                        config={config}
                        onChange={(next) => onUpdateConfig(node.id, next)}
                      />
                    ) : tool ? (
                      <GenericConfig
                        schema={tool.config_schema}
                        config={config}
                        onChange={(next) => onUpdateConfig(node.id, next)}
                      />
                    ) : (
                      <p className="rounded-box border border-warning/40 bg-warning/10 p-3 text-xs text-base-content/70">
                        The <span className="font-mono">{node.data.toolType}</span> tool manifest
                        isn&apos;t loaded, so its config form can&apos;t render. Check the tool
                        registry request in the header error.
                      </p>
                    )}
                    {!unsaved && errors.length > 0 && (
                      <div role="alert" className="alert alert-error mt-3 items-start py-2 text-xs">
                        <AlertCircle size={14} className="mt-0.5 shrink-0" />
                        <ul className="flex flex-col gap-0.5">
                          {errors.map((message) => (
                            <li key={message}>{message}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    <div className="mt-3 flex items-center justify-end gap-2 border-t border-base-300 pt-3">
                      <span className="text-xs text-base-content/50">
                        {unsaved
                          ? "Unsaved changes in this node."
                          : errors.length > 0
                            ? "Saved, but it will not pass Deploy yet."
                            : validated
                              ? "Saved and valid."
                              : "Saved."}
                      </span>
                      <button
                        type="button"
                        onClick={() => void onSaveNode(node.id)}
                        disabled={!unsaved || savingNodeId !== null}
                        className="btn btn-primary btn-sm"
                      >
                        {savingThis ? <span className="loading loading-spinner loading-xs" /> : <Save size={14} />}
                        Save node
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
