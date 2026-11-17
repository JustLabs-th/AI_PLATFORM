import { memo } from "react";
import { NodeResizer, type NodeProps } from "@xyflow/react";
import { LandPlot } from "lucide-react";
import type { DiagramNode } from "@/lib/monitoringDiagram";

function ZoneNodeImpl({ data, selected }: NodeProps<DiagramNode>) {
  const zoneColor = String(data.zoneColor || "var(--color-info)");

  return (
    <div
      className="h-full w-full rounded-box border-2 border-dashed"
      style={{
        borderColor: selected ? "var(--color-primary)" : zoneColor,
        backgroundColor: `color-mix(in srgb, ${zoneColor} 10%, transparent)`,
      }}
    >
      <NodeResizer isVisible={selected && data.editorMode === "edit"} minWidth={420} minHeight={280} color="var(--color-primary)" />
      <div className="flex items-center gap-1.5 px-3 py-2" style={{ color: zoneColor }}>
        <LandPlot size={14} />
        <span className="text-sm font-black">{String(data.label || "Project Zone")}</span>
        {Boolean(data.projectName) && (
          <span className="badge badge-info badge-soft badge-sm">{String(data.projectName)}</span>
        )}
      </div>
    </div>
  );
}

export const ZoneNode = memo(ZoneNodeImpl);
