"use client";

// Edge-style controls shown inline in the SAME toolbar row as EditorToolbar
// (Back/Export/Import/...) when an edge is selected — rendered as
// EditorToolbar's `children`, not its own floating panel, so it always
// reads as one continuous toolbar instead of two separate boxes that can
// drift apart or overlap depending on viewport width.
import React from "react";
import type { Edge } from "@xyflow/react";
import { Divider, IconButton, ToggleButton, ToggleButtonGroup, Box } from "@mui/material";
import { Delete } from "@mui/icons-material";
import ArrowRightAltIcon from "@mui/icons-material/ArrowRightAlt";
import RemoveIcon from "@mui/icons-material/Remove";
import SyncAltIcon from "@mui/icons-material/SyncAlt";
import { ColorSwatchInput } from "@/components/ColorSwatchInput";

export type EdgeDirection = "none" | "forward" | "backward" | "both";
export type EdgeDash = "solid" | "dashed";

interface EdgeStyleToolbarProps {
  selectedEdge: Edge | null;
  selectedEdgeDirection: EdgeDirection;
  selectedEdgeDash: EdgeDash;
  selectedEdgeColor: string;
  selectedEdgeWidth: number;
  selectedEdgeArrowSize: number;
  onSetType: (edgeType: "step" | "straight" | "smoothstep" | "default") => void;
  onSetDirection: (direction: EdgeDirection) => void;
  onSetDash: (dash: EdgeDash) => void;
  onSetColor: (hex: string) => void;
  onSetWidth: (width: number) => void;
  onSetArrowSize: (size: number) => void;
  onDelete: () => void;
}

// Explicit color on every button on purpose — this toolbar's Paper is
// hardcoded bgcolor:"#000" regardless of the app's light/dark theme setting,
// but MUI's default (unselected) ToggleButton text color comes from the
// active theme (theme.palette.text.primary) and is NOT hardcoded here. On a
// light-mode theme that default resolves to near-black text, which is
// invisible against this toolbar's black background — every icon-only
// button below already set its own color and rendered fine; the ones that
// didn't (Step/Straight/Round/Bezier, Arrow direction, S/M/L) went blank.
const btnSx = {
  px: 1, fontSize: "0.68rem", textTransform: "none" as const, minWidth: 0, color: "#ccc",
  "&.Mui-selected": { color: "#fff", bgcolor: "rgba(25,118,210,0.35)" },
  "&.Mui-selected:hover": { bgcolor: "rgba(25,118,210,0.45)" },
};
const iconBtnSx = {
  px: 0.75, color: "#ccc",
  "&.Mui-selected": { color: "#fff", bgcolor: "rgba(25,118,210,0.35)" },
  "&.Mui-selected:hover": { bgcolor: "rgba(25,118,210,0.45)" },
};
const dividerSx = { bgcolor: "#444", mx: 0.25 };

function WidthIcon({ h }: { h: number }) {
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

export function EdgeStyleToolbar({
  selectedEdge, selectedEdgeDirection, selectedEdgeDash, selectedEdgeColor, selectedEdgeWidth, selectedEdgeArrowSize,
  onSetType, onSetDirection, onSetDash, onSetColor, onSetWidth, onSetArrowSize, onDelete,
}: EdgeStyleToolbarProps) {
  if (!selectedEdge) return null;

  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
        <ToggleButtonGroup size="small" exclusive value={selectedEdge.type || "step"} onChange={(_, v) => v && onSetType(v)}>
          <ToggleButton value="step" title="Step (right angles)" sx={btnSx}>Step</ToggleButton>
          <ToggleButton value="straight" title="Straight line" sx={btnSx}>Straight</ToggleButton>
          <ToggleButton value="smoothstep" title="Step with rounded corners" sx={btnSx}>Round</ToggleButton>
          <ToggleButton value="default" title="Flowing bezier curve" sx={btnSx}>Bezier</ToggleButton>
        </ToggleButtonGroup>

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <ToggleButtonGroup size="small" exclusive value={selectedEdgeDash} onChange={(_, v) => v && onSetDash(v)}>
          <ToggleButton value="solid" title="Solid" sx={iconBtnSx}><SolidIcon /></ToggleButton>
          <ToggleButton value="dashed" title="Dashed" sx={iconBtnSx}><DashedIcon /></ToggleButton>
        </ToggleButtonGroup>

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <ToggleButtonGroup size="small" exclusive value={selectedEdgeDirection} onChange={(_, v) => v && onSetDirection(v)}>
          <ToggleButton value="none" title="No arrow" sx={iconBtnSx}><RemoveIcon sx={{ fontSize: 16 }} /></ToggleButton>
          <ToggleButton value="forward" title="Source → Target" sx={iconBtnSx}><ArrowRightAltIcon sx={{ fontSize: 16 }} /></ToggleButton>
          <ToggleButton value="backward" title="Target → Source" sx={iconBtnSx}><ArrowRightAltIcon sx={{ fontSize: 16, transform: "scaleX(-1)" }} /></ToggleButton>
          <ToggleButton value="both" title="Both directions" sx={iconBtnSx}><SyncAltIcon sx={{ fontSize: 16 }} /></ToggleButton>
        </ToggleButtonGroup>

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <ToggleButtonGroup size="small" exclusive value={selectedEdgeArrowSize} onChange={(_, v) => v && onSetArrowSize(v)}>
          <ToggleButton value={12} title="Small arrow" sx={btnSx}>S</ToggleButton>
          <ToggleButton value={18} title="Medium arrow" sx={btnSx}>M</ToggleButton>
          <ToggleButton value={26} title="Large arrow" sx={btnSx}>L</ToggleButton>
        </ToggleButtonGroup>

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <ToggleButtonGroup size="small" exclusive value={selectedEdgeWidth} onChange={(_, v) => v && onSetWidth(v)}>
          <ToggleButton value={1} title="Thin" sx={iconBtnSx}><WidthIcon h={1} /></ToggleButton>
          <ToggleButton value={2} title="Medium" sx={iconBtnSx}><WidthIcon h={2} /></ToggleButton>
          <ToggleButton value={4} title="Thick" sx={iconBtnSx}><WidthIcon h={4} /></ToggleButton>
        </ToggleButtonGroup>

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <ColorSwatchInput label="Line color" value={selectedEdgeColor} onChange={onSetColor} compact size={28} />

        <Divider orientation="vertical" flexItem sx={dividerSx} />

        <IconButton size="small" title="Delete edge" onClick={onDelete} sx={{ color: "#f44336" }}>
          <Delete sx={{ fontSize: 18 }} />
        </IconButton>
    </Box>
  );
}
