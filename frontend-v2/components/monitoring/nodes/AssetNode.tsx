import { Handle, Position, type NodeProps } from "@xyflow/react";
import { assetIcon } from "@/components/monitoring/assetIcon";
import { statusColor, type AssetType, type DiagramNode } from "@/lib/monitoringDiagram";
import type { EdgeResources } from "@/lib/edgeResources";
import { EdgeResourceStats } from "@/components/monitoring/nodes/EdgeResourceStats";

export function AssetNode({ data, selected }: NodeProps<DiagramNode>) {
  const type = String(data.assetType || "server") as AssetType;
  const color = statusColor(data.liveStatus);
  const isMappedResource = type === "edge" || type === "camera" || Boolean(data.hostKey);
  const resources = type !== "camera" ? (data.resources as EdgeResources | null | undefined) : null;

  return (
    <div
      className="overflow-hidden rounded-box border-2 bg-base-100 shadow-md"
      style={{
        width: type === "camera" ? 175 : 230,
        borderColor: selected ? "var(--color-primary)" : isMappedResource ? color : "var(--color-base-300)",
      }}
    >
      <Handle type="target" position={Position.Top} />
      <div className="flex items-center gap-2.5 p-2.5">
        <span style={{ color: isMappedResource ? color : "var(--color-secondary)" }}>{assetIcon(type)}</span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-bold">{String(data.label || type)}</p>
          <p
            className={`truncate text-[10px] ${isMappedResource ? "" : "text-base-content/50"}`}
            style={isMappedResource ? { color } : undefined}
          >
            {isMappedResource
              ? String(data.liveStatus || "Not mapped")
              : type === "custom"
                ? String(data.typeName || "Custom").toUpperCase()
                : type.replace("_", " ").toUpperCase()}
          </p>
        </div>
        {isMappedResource && (
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: color, boxShadow: `0 0 8px ${color}` }}
          />
        )}
      </div>
      {resources && <EdgeResourceStats resources={resources} />}
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}
