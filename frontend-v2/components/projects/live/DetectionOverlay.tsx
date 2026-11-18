import type { LiveOverlayObject, LiveOverlayZone } from "@/lib/cameraCaptureApi";
import { visibleBones, visibleJoints, type PoseOverlayPerson } from "@/lib/poseSkeleton";

const BOX_COLOR = "#67e8f9";
const ZONE_COLOR = "#8b5cf6";
// A person standing in a zone is drawn amber so the ones that trigger events stand out.
const POSE_COLOR = "#34d399";
const POSE_IN_ZONE_COLOR = "#fbbf24";

interface DetectionOverlayProps {
  objects: LiveOverlayObject[];
  /** Pose people; empty unless a pose model is the primary model. */
  people?: PoseOverlayPerson[];
  zones: LiveOverlayZone[];
  /** Intrinsic video size; the SVG uses it as its coordinate space so strokes
   * and text keep their proportions instead of stretching with the frame. */
  width: number;
  height: number;
}

/**
 * Corner-bracket detection boxes drawn over the live video. Overlay
 * coordinates are normalized [0,1]; they are scaled to video pixels here.
 */
export function DetectionOverlay({ objects, people = [], zones, width, height }: DetectionOverlayProps) {
  const unit = width / 1000; // 1 unit = 0.1% of the frame width
  const fontSize = 16 * unit;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="pointer-events-none absolute inset-0 h-full w-full"
      aria-hidden
    >
      {zones.map((zone) => (
        <polygon
          key={zone.id}
          points={zone.polygon.map((p) => `${p.x * width},${p.y * height}`).join(" ")}
          fill={ZONE_COLOR}
          fillOpacity={0.08}
          stroke={ZONE_COLOR}
          strokeWidth={1.5 * unit}
        />
      ))}
      {/* Keyed by position: with tracking off every object has track_id -1,
          and duplicate keys made React leave stale boxes on screen. */}
      {objects.map((o, i) => (
        <DetectionBox key={i} object={o} width={width} height={height} unit={unit} fontSize={fontSize} />
      ))}
      {people.map((person, i) => (
        <PoseSkeleton key={i} person={person} width={width} height={height} unit={unit} />
      ))}
    </svg>
  );
}

function PoseSkeleton({
  person,
  width,
  height,
  unit,
}: {
  person: PoseOverlayPerson;
  width: number;
  height: number;
  unit: number;
}) {
  const color = person.in_zone ? POSE_IN_ZONE_COLOR : POSE_COLOR;
  const [bx, by, bw, bh] = person.bbox;
  return (
    <g>
      <rect
        x={bx * width}
        y={by * height}
        width={bw * width}
        height={bh * height}
        fill="none"
        stroke={color}
        strokeOpacity={0.45}
        strokeWidth={1.2 * unit}
        strokeDasharray={`${4 * unit} ${3 * unit}`}
      />
      {visibleBones(person.keypoints).map((s, i) => (
        <line
          key={i}
          x1={s.x1 * width}
          y1={s.y1 * height}
          x2={s.x2 * width}
          y2={s.y2 * height}
          stroke={color}
          strokeWidth={3 * unit}
          strokeLinecap="round"
        />
      ))}
      {visibleJoints(person.keypoints).map((p, i) => (
        <circle key={i} cx={p[0] * width} cy={p[1] * height} r={3.5 * unit} fill="#fff" stroke={color} strokeWidth={1.5 * unit} />
      ))}
    </g>
  );
}

function DetectionBox({
  object,
  width,
  height,
  unit,
  fontSize,
}: {
  object: LiveOverlayObject;
  width: number;
  height: number;
  unit: number;
  fontSize: number;
}) {
  const [nx, ny, nw, nh] = object.bbox;
  const x = nx * width;
  const y = ny * height;
  const w = nw * width;
  const h = nh * height;
  const corner = Math.min(Math.max(Math.min(w, h) * 0.22, 4 * unit), 30 * unit);
  const cornerStroke = 3 * unit;

  const brackets = [
    `M${x},${y + corner} V${y} H${x + corner}`,
    `M${x + w - corner},${y} H${x + w} V${y + corner}`,
    `M${x + w},${y + h - corner} V${y + h} H${x + w - corner}`,
    `M${x + corner},${y + h} H${x} V${y + h - corner}`,
  ].join(" ");

  // A wide box gets "Class 12 · 97%" right-aligned above it, like a
  // tracker label; a narrow one (e.g. a single OCR character) gets just the
  // class, centred, so neighbouring labels do not run into each other.
  const wide = w > fontSize * 6;
  const tracked = object.track_id >= 0;
  const label = wide
    ? `${object.class_name}${tracked ? ` ${object.track_id}` : ""} · ${Math.round(object.confidence * 100)}%`
    : object.class_name;
  const labelSize = wide ? fontSize : Math.min(fontSize, Math.max(w * 1.1, fontSize * 0.7));
  const above = y - labelSize * 0.45;
  const labelY = above - labelSize < 0 ? y + h + labelSize * 1.1 : above;

  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        fill={BOX_COLOR}
        fillOpacity={0.06}
        stroke={BOX_COLOR}
        strokeOpacity={0.55}
        strokeWidth={1.2 * unit}
      />
      <path
        d={brackets}
        fill="none"
        stroke={BOX_COLOR}
        strokeWidth={cornerStroke}
        strokeLinecap="square"
      />
      <text
        x={wide ? x + w : x + w / 2}
        y={labelY}
        textAnchor={wide ? "end" : "middle"}
        fontSize={labelSize}
        fontWeight={600}
        fill="#fff"
        stroke="rgba(0,0,0,0.65)"
        strokeWidth={3 * unit}
        paintOrder="stroke"
        style={{ letterSpacing: "0.02em" }}
      >
        {label}
      </text>
    </g>
  );
}
