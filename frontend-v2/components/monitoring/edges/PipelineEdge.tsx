import { memo, type CSSProperties } from "react";
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  type EdgeProps,
} from "@xyflow/react";
import { useMonitorMode } from "@/components/monitoring/MonitorModeContext";

const PACKET_CONFIG: Record<string, { duration: number; count: number }> = {
  slow: { duration: 4.5, count: 2 },
  flow: { duration: 2.4, count: 3 },
  fast_flow: { duration: 1.05, count: 4 },
  reverse: { duration: 2.4, count: 3 },
  bidirectional: { duration: 2.8, count: 3 },
  burst: { duration: 1.5, count: 7 },
};

function PipelineEdgeImpl(props: EdgeProps) {
  const { id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, selected, label } = props;
  const data = (props.data || {}) as Record<string, unknown>;
  const lineStyle = String(data.lineStyle || "smoothstep");
  const linePattern = String(data.linePattern || "solid");
  const animationType = String(data.animationType || "flow");
  const protocol = String(data.protocol || "ethernet").toUpperCase();
  const dataType = String(data.dataType || "telemetry").replace("_", " ");
  const showLabel = data.showLabel !== false;
  const stroke = String(props.style?.stroke || "var(--color-info)");

  const pathResult =
    lineStyle === "straight"
      ? getStraightPath({ sourceX, sourceY, targetX, targetY })
      : lineStyle === "default"
        ? getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
        : getSmoothStepPath({
            sourceX,
            sourceY,
            targetX,
            targetY,
            sourcePosition,
            targetPosition,
            borderRadius: lineStyle === "step" ? 0 : 8,
          });
  const [edgePath, labelX, labelY] = pathResult;

  const animationStyle: CSSProperties = {};
  if (linePattern === "dashed") animationStyle.strokeDasharray = "12 8";
  else if (linePattern === "dotted") {
    animationStyle.strokeDasharray = "2 8";
    animationStyle.strokeLinecap = "round";
  } else if (linePattern === "dash_dot") animationStyle.strokeDasharray = "14 7 2 7";

  // Moving packets are a monitoring view: in Edit mode they only cost frames
  // (every packet is an SMIL animation repainted every frame).
  const mode = useMonitorMode();
  const packets = mode === "monitor" ? PACKET_CONFIG[animationType] : undefined;

  const renderPackets = (direction: "forward" | "reverse", opacity = 1) => {
    if (!packets) return null;
    return Array.from({ length: packets.count }).map((_, index) => (
      <circle
        key={`${direction}-${index}`}
        r={animationType === "burst" ? 4.5 : 4}
        fill={direction === "forward" ? stroke : "var(--color-warning)"}
        stroke="var(--color-base-100)"
        strokeWidth={1}
        opacity={opacity}
      >
        <animateMotion
          path={edgePath}
          dur={`${packets.duration}s`}
          begin={`${(-(index * packets.duration)) / packets.count}s`}
          repeatCount="indefinite"
          calcMode="linear"
          keyPoints={direction === "forward" ? "0;1" : "1;0"}
          keyTimes="0;1"
        />
      </circle>
    ));
  };

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          ...props.style,
          stroke,
          strokeWidth: selected ? 4 : Number(props.style?.strokeWidth || 2),
          ...animationStyle,
        }}
      />
      {renderPackets(animationType === "reverse" ? "reverse" : "forward")}
      {animationType === "bidirectional" && renderPackets("reverse", 0.9)}
      {showLabel && (
        <EdgeLabelRenderer>
          <div
            className="nodrag nopan absolute rounded-field border bg-base-100 px-1.5 py-0.5 text-[9px] font-extrabold whitespace-nowrap shadow"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
              borderColor: selected ? "var(--color-primary)" : "var(--color-base-300)",
            }}
          >
            {String(label || "Data Flow")} &middot; {protocol} &middot; {dataType}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export const PipelineEdge = memo(PipelineEdgeImpl);
