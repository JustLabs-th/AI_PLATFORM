"use client";

// Style controls for a selected "Straight Line" node (lineNode), shown
// inline in the SAME toolbar row as EditorToolbar — mirrors EdgeStyleToolbar
// exactly (same reasoning: one continuous toolbar instead of a separate
// floating panel), just for the decorative line node instead of edges.
import React from "react";
import type { Node } from "@xyflow/react";
import { Divider, IconButton, ToggleButton, ToggleButtonGroup, Box } from "@mui/material";
import { Delete } from "@mui/icons-material";
import ArrowRightAltIcon from "@mui/icons-material/ArrowRightAlt";
import RemoveIcon from "@mui/icons-material/Remove";
import SyncAltIcon from "@mui/icons-material/SyncAlt";
import { ColorSwatchInput } from "@/components/ColorSwatchInput";

export type LineDash = "solid" | "dashed";
export type LineDirection = "none" | "forward" | "backward" | "both";
export type LineCapStyle = "straight" | "round";

interface LineStyleToolbarProps {
  selectedLineNode: Node | null;
  selectedLineDash: LineDash;
  selectedLineColor: string;
  selectedLineThickness: number;
  selectedLineDirection: LineDirection;
  selectedLineArrowSize: number;
  selectedLineCapStyle: LineCapStyle;
  onSetDash: (dash: LineDash) => void;
  onSetColor: (hex: string) => void;
  onSetThickness: (px: number) => void;
  onSetDirection: (direction: LineDirection) => void;
  onSetArrowSize: (size: number) => void;
  onSetCapStyle: (style: LineCapStyle) => void;
  onDelete: () => void;
}

// Same reasoning as EdgeStyleToolbar's btnSx/iconBtnSx — this toolbar's
// Paper is hardcoded bgcolor:"#000" regardless of the app's light/dark
// theme, but MUI's default unselected text/icon color comes from the
// active theme and isn't hardcoded, so every button needs its own explicit
// color or it goes invisible on a light-mode theme.
const iconBtnSx = {
  px: 0.75, color: "#ccc",
  "&.Mui-selected": { color: "#fff", bgcolor: "rgba(25,118,210,0.35)" },
  "&.Mui-selected:hover": { bgcolor: "rgba(25,118,210,0.45)" },
};
const dividerSx = { bgcolor: "#444", mx: 0.25 };

function ThicknessIcon({ h }: { h: number }) {
  return <Box sx={{ width: 18, height: `${h}px`, bgcolor: "currentColor", borderRadius: "2px" }} />;
}
function DashedIcon() {
  return (
    <Box sx={{ width: 18, height: 2, backgroundImage: "linear-gradient(90deg, currentColor 60%, transparent 0%)", backgroundSize: "6px 2px" }} />
  );
}
function SolidIcon() {
  return <Box sx={{ width: 18, height: 2, bgcolor: "currentColor" }} />;
}
// A line node is one fixed segment, not a routed path between two different
// nodes — there's no equivalent to an edge's Step/Round/Bezier corner
// shaping here, only whether its two ends are squared off or rounded.
function StraightCapIcon() {
  return <Box sx={{ width: 16, height: 6, bgcolor: "currentColor" }} />;
}
function RoundCapIcon() {
  return <Box sx={{ width: 16, height: 6, bgcolor: "currentColor", borderRadius: "3px" }} />;
}

export function LineStyleToolbar({
  selectedLineNode, selectedLineDash, selectedLineColor, selectedLineThickness,
  selectedLineDirection, selectedLineArrowSize, selectedLineCapStyle,
  onSetDash, onSetColor, onSetThickness, onSetDirection, onSetArrowSize, onSetCapStyle, onDelete,
}: LineStyleToolbarProps) {
  if (!selectedLineNode) return null;

  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
        <ToggleButtonGroup size="small" exclusive value={selectedLineCapStyle} onChange={(_, v) => v && onSetCapStyle(v)}>
          <ToggleButton value="straight" title="Straight ends" sx={iconBtnSx}><StraightCapIcon /></ToggleButton>
          <ToggleButton value="round" title="Round ends" sx={iconBtnSx}><RoundCapIcon /></ToggleButton>
        </ToggleButtonGroup>

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <ToggleButtonGroup size="small" exclusive value={selectedLineDash} onChange={(_, v) => v && onSetDash(v)}>
          <ToggleButton value="solid" title="Solid" sx={iconBtnSx}><SolidIcon /></ToggleButton>
          <ToggleButton value="dashed" title="Dashed" sx={iconBtnSx}><DashedIcon /></ToggleButton>
        </ToggleButtonGroup>

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <ToggleButtonGroup size="small" exclusive value={selectedLineDirection} onChange={(_, v) => v && onSetDirection(v)}>
          <ToggleButton value="none" title="No arrow" sx={iconBtnSx}><RemoveIcon sx={{ fontSize: 16 }} /></ToggleButton>
          <ToggleButton value="forward" title="Arrow at end" sx={iconBtnSx}><ArrowRightAltIcon sx={{ fontSize: 16 }} /></ToggleButton>
          <ToggleButton value="backward" title="Arrow at start" sx={iconBtnSx}><ArrowRightAltIcon sx={{ fontSize: 16, transform: "scaleX(-1)" }} /></ToggleButton>
          <ToggleButton value="both" title="Both ends" sx={iconBtnSx}><SyncAltIcon sx={{ fontSize: 16 }} /></ToggleButton>
        </ToggleButtonGroup>

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <ToggleButtonGroup size="small" exclusive value={selectedLineArrowSize} onChange={(_, v) => v && onSetArrowSize(v)}>
          <ToggleButton value={10} title="Small arrow" sx={{ ...iconBtnSx, px: 1, fontSize: "0.68rem" }}>S</ToggleButton>
          <ToggleButton value={14} title="Medium arrow" sx={{ ...iconBtnSx, px: 1, fontSize: "0.68rem" }}>M</ToggleButton>
          <ToggleButton value={20} title="Large arrow" sx={{ ...iconBtnSx, px: 1, fontSize: "0.68rem" }}>L</ToggleButton>
        </ToggleButtonGroup>

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <ToggleButtonGroup size="small" exclusive value={selectedLineThickness} onChange={(_, v) => v && onSetThickness(v)}>
          <ToggleButton value={2} title="Thin" sx={iconBtnSx}><ThicknessIcon h={2} /></ToggleButton>
          <ToggleButton value={3} title="Medium" sx={iconBtnSx}><ThicknessIcon h={3} /></ToggleButton>
          <ToggleButton value={6} title="Thick" sx={iconBtnSx}><ThicknessIcon h={6} /></ToggleButton>
          <ToggleButton value={12} title="Extra thick" sx={iconBtnSx}><ThicknessIcon h={12} /></ToggleButton>
        </ToggleButtonGroup>

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <ColorSwatchInput label="Line color" value={selectedLineColor} onChange={onSetColor} compact size={28} />

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <IconButton size="small" title="Delete line" onClick={onDelete} sx={{ color: "#f44336" }}>
          <Delete sx={{ fontSize: 18 }} />
        </IconButton>
    </Box>
  );
}
