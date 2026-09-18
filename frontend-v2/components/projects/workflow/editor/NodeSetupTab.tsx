"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Plus, Trash2 } from "lucide-react";
import { GenericConfig } from "./GenericConfig";
import { CameraConfig } from "./CameraConfig";
import { EventConfig } from "./EventConfig";
import { ModelConfig } from "./ModelConfig";
import { toolIcon } from "./toolIcon";
import type { FlowData, FlowNode, ToolManifest } from "@/lib/workflowEditor/types";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";

interface NodeSetupTabProps {
  projectKey: string;
  tools: ToolManifest[];
  nodes: FlowNode<FlowData>[];
  edges: EdgeWithCameras[];
  onAddNode: (tool: ToolManifest) => void;
  onUpdateConfig: (nodeId: string, config: Record<string, unknown>) => void;
  onRemoveNode: (nodeId: string) => void;
}

export function NodeSetupTab({
  projectKey,
  tools,
  nodes,
  edges,
  onAddNode,
  onUpdateConfig,
  onRemoveNode,
}: NodeSetupTabProps) {
  const toolNodes = nodes.filter((n) => n.data.kind === "tool");
  const [expandedId, setExpandedId] = useState<string | null>(null);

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
          {tools.map((tool) => (
            <button
              key={tool.type}
              type="button"
              onClick={() => onAddNode(tool)}
              className="btn btn-outline btn-xs gap-1.5"
            >
              <Plus size={12} />
              <span className="text-base-content/60">{toolIcon(tool.type)}</span>
              {tool.display_name || tool.name || tool.type}
            </button>
          ))}
        </div>
      </div>

      {toolNodes.length === 0 ? (
        <p className="rounded-box border border-dashed border-base-300 p-8 text-center text-sm text-base-content/40">
          No nodes yet — add one to get started.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {toolNodes.map((node) => {
            const open = expandedId === node.id;
            const config = (node.data.config as Record<string, unknown>) ?? {};
            const touched = Object.keys(config).length > 0;
            const complete = node.data.configComplete !== false;
            const tool = tools.find((t) => t.type === node.data.toolType);
            return (
              <li key={node.id} className="rounded-box border border-base-300 bg-base-100">
                <div
                  className="flex cursor-pointer items-center gap-2 px-3 py-2.5"
                  onClick={() => setExpandedId(open ? null : node.id)}
                >
                  {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <span className="text-base-content/60">{toolIcon(node.data.toolType)}</span>
                  {touched && complete && <CheckCircle2 size={13} className="text-success" />}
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
                    {node.data.toolType === "camera" ? (
                      <CameraConfig
                        projectKey={projectKey}
                        nodeKey={String(node.data.nodeKey ?? node.id)}
                        config={config}
                        edges={edges}
                        onChange={(next) => onUpdateConfig(node.id, next)}
                      />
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
