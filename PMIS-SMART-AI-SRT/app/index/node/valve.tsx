import React from "react";

export type ValveVariant = "gate" | "ball" | "butterfly" | "check" | "two-way";
export type ValveState = "open" | "closed" | "partial";

export interface ValveIconProps {
  size?: number;
  color?: string;
  variant?: ValveVariant;
  state?: ValveState;
  className?: string;
  style?: React.CSSProperties;
  label?: string;
}

// ─── helpers ─────────────────────────────────────────────────────────────────

const opacityMap: Record<ValveState, number> = {
  open: 1,
  closed: 1,
  partial: 1,
};

// ─── sub-icons ────────────────────────────────────────────────────────────────

/** Ball Valve — ท่อ + วงกลม + แฮนเดิลหมุน */
const BallValveIcon: React.FC<{ color: string; state: ValveState }> = ({
  color,
  state,
}) => {
  const handleAngle = state === "open" ? 0 : state === "closed" ? 90 : 45;
  return (
    <g stroke={color} fill="none" strokeLinecap="round" strokeLinejoin="round">
      {/* pipe left */}
      <line x1="2" y1="10" x2="8" y2="10" strokeWidth="2.2" />
      <line x1="2" y1="14" x2="8" y2="14" strokeWidth="2.2" />
      {/* pipe right */}
      <line x1="16" y1="10" x2="22" y2="10" strokeWidth="2.2" />
      <line x1="16" y1="14" x2="22" y2="14" strokeWidth="2.2" />
      {/* body circle */}
      <circle cx="12" cy="12" r="4.5" strokeWidth="2" />
      {/* bore (open = horizontal slot visible) */}
      {state !== "closed" && (
        <line
          x1="8"
          y1="12"
          x2="16"
          y2="12"
          strokeWidth="1.4"
          stroke={color}
          opacity={state === "partial" ? 0.5 : 0.9}
        />
      )}
      {/* handle stem */}
      <g
        transform={`rotate(${handleAngle}, 12, 12)`}
        style={{ transition: "transform 0.3s ease" }}
      >
        <line x1="12" y1="7.5" x2="12" y2="3.5" strokeWidth="2" />
        <line x1="9.5" y1="3.5" x2="14.5" y2="3.5" strokeWidth="2" />
      </g>
    </g>
  );
};

/** Gate Valve — ลิ่มเลื่อนขึ้น-ลง */
const GateValveIcon: React.FC<{ color: string; state: ValveState }> = ({
  color,
  state,
}) => {
  const gateY = state === "open" ? 3 : state === "closed" ? 9 : 6;
  return (
    <g stroke={color} fill="none" strokeLinecap="round" strokeLinejoin="round">
      {/* pipes */}
      <line x1="2" y1="10" x2="9" y2="10" strokeWidth="2.2" />
      <line x1="2" y1="14" x2="9" y2="14" strokeWidth="2.2" />
      <line x1="15" y1="10" x2="22" y2="10" strokeWidth="2.2" />
      <line x1="15" y1="14" x2="22" y2="14" strokeWidth="2.2" />
      {/* body frame */}
      <rect x="8.5" y="8.5" width="7" height="7" rx="0.5" strokeWidth="1.8" />
      {/* stem */}
      <line x1="12" y1={gateY + 1} x2="12" y2="2" strokeWidth="1.8" />
      <line x1="10" y1="2" x2="14" y2="2" strokeWidth="1.8" />
      {/* gate wedge */}
      <rect
        x="9.5"
        y={gateY}
        width="5"
        height="3.5"
        rx="0.3"
        strokeWidth="1.5"
        fill={color}
        fillOpacity={0.15}
        style={{ transition: "y 0.3s ease" }}
      />
    </g>
  );
};

/** Butterfly Valve — disc หมุนกลางท่อ */
const ButterflyValveIcon: React.FC<{ color: string; state: ValveState }> = ({
  color,
  state,
}) => {
  const discAngle = state === "open" ? 0 : state === "closed" ? 80 : 40;
  // disc แสดงเป็น ellipse หมุน
  const rx = state === "open" ? 0.5 : state === "closed" ? 3.5 : 2;
  const ry = 3.5;
  return (
    <g stroke={color} fill="none" strokeLinecap="round" strokeLinejoin="round">
      {/* outer ring / body */}
      <circle cx="12" cy="12" r="6" strokeWidth="2" />
      {/* pipe stubs */}
      <line x1="2" y1="12" x2="6" y2="12" strokeWidth="2.2" />
      <line x1="18" y1="12" x2="22" y2="12" strokeWidth="2.2" />
      {/* disc */}
      <ellipse
        cx="12"
        cy="12"
        rx={rx}
        ry={ry}
        strokeWidth="1.6"
        fill={color}
        fillOpacity={0.18}
        style={{ transition: "rx 0.3s ease" }}
      />
      {/* stem top */}
      <line x1="12" y1="6" x2="12" y2="3" strokeWidth="1.8" />
      <line x1="10.5" y1="3" x2="13.5" y2="3" strokeWidth="1.8" />
    </g>
  );
};

/** Check Valve — ท่อ + ลิ้นเปิดเดียว */
const CheckValveIcon: React.FC<{ color: string; state: ValveState }> = ({
  color,
  state,
}) => {
  return (
    <g stroke={color} fill="none" strokeLinecap="round" strokeLinejoin="round">
      {/* pipes */}
      <line x1="2" y1="10" x2="10" y2="10" strokeWidth="2.2" />
      <line x1="2" y1="14" x2="10" y2="14" strokeWidth="2.2" />
      <line x1="14" y1="10" x2="22" y2="10" strokeWidth="2.2" />
      <line x1="14" y1="14" x2="22" y2="14" strokeWidth="2.2" />
      {/* body */}
      <rect x="9.5" y="8" width="5" height="8" rx="0.5" strokeWidth="1.8" />
      {/* clapper */}
      <line
        x1="12"
        y1="9"
        x2="12"
        y2="15"
        strokeWidth="1.4"
        stroke={color}
        opacity={0.5}
      />
      {/* arrow showing flow direction */}
      <polyline
        points="11,11 13,12 11,13"
        strokeWidth="1.5"
        fill="none"
        opacity={state === "closed" ? 0.3 : 0.9}
      />
    </g>
  );
};

/** 2-Way Valve — สามเหลี่ยมสองอันปลายหันเข้าหากัน + ท่อ + แฮนเดิล */
const TwoWayValveIcon: React.FC<{ color: string; state: ValveState }> = ({
  color,
  state,
}) => {
  const gap = state === "open" ? 2.2 : state === "closed" ? 0 : 1.1;
  const cx = 12;
  const lTip = cx - gap;
  const lBase = lTip - 5;
  const rTip = cx + gap;
  const rBase = rTip + 5;

  return (
    <g stroke={color} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <line x1="2" y1="12" x2={lBase} y2="12" strokeWidth="2.2" />
      <line x1={rBase} y1="12" x2="22" y2="12" strokeWidth="2.2" />
      <polygon
        points={`${lBase},8 ${lBase},16 ${lTip},12`}
        strokeWidth="1.8"
        fill={color}
        fillOpacity={state === "closed" ? 0.25 : 0.12}
        style={{ transition: "all 0.3s ease" }}
      />
      <polygon
        points={`${rBase},8 ${rBase},16 ${rTip},12`}
        strokeWidth="1.8"
        fill={color}
        fillOpacity={state === "closed" ? 0.25 : 0.12}
        style={{ transition: "all 0.3s ease" }}
      />
      <line x1="12" y1="8" x2="12" y2="3.5" strokeWidth="1.8" />
      <line x1="10" y1="3.5" x2="14" y2="3.5" strokeWidth="1.8" />
    </g>
  );
};

// ─── main component ───────────────────────────────────────────────────────────

export const ValveIcon: React.FC<ValveIconProps> = ({
  size = 24,
  color = "#888",
  variant = "ball",
  state = "open",
  className,
  style,
  label,
}) => {
  const body = (() => {
    switch (variant) {
      case "gate":
        return <GateValveIcon color={color} state={state} />;
      case "butterfly":
        return <ButterflyValveIcon color={color} state={state} />;
      case "check":
        return <CheckValveIcon color={color} state={state} />;
      case "two-way":
        return <TwoWayValveIcon color={color} state={state} />;
      default:
        return <BallValveIcon color={color} state={state} />;
    }
  })();

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-label={label ?? `${variant} valve (${state})`}
      role="img"
      className={className}
      style={style}
    >
      {body}
    </svg>
  );
};

export default ValveIcon;

// ─── Demo (ลบออกได้) ──────────────────────────────────────────────────────────
/*
import ValveIcon from "./ValveIcon";

<ValveIcon />                                      // ball, open, #888, 24px
<ValveIcon variant="gate" state="closed" size={48} color="#e53935" />
<ValveIcon variant="butterfly" state="partial" size={32} color="#1976d2" />
<ValveIcon variant="check" size={20} color="#2e7d32" />
*/