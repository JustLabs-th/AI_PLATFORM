"use client";

// Config dialog body for the generic "Shape" node (rectangle / rounded /
// circle / diamond) — variant picker, center text, fill/border color +
// width/style, and an optional IP Address field that drives the same
// green/red/gray status dot every IP-bearing node type already uses (see
// applyHealthToNodes in scada-ai/page.tsx).
import React from "react";
import {
  Stack, TextField, ToggleButton, ToggleButtonGroup, Select, MenuItem,
  InputLabel, FormControl, Typography, Divider, Box,
} from "@mui/material";
import CropSquareIcon from "@mui/icons-material/CropSquare";
import RoundedCornerIcon from "@mui/icons-material/RoundedCorner";
import CircleIcon from "@mui/icons-material/RadioButtonUnchecked";
import { ColorSwatchInput } from "@/components/ColorSwatchInput";

// MUI has no plain rhombus/diamond, stadium/pill, or cylinder icon — draw
// them by hand instead of reaching for a lookalike that confuses users
// (ChangeHistoryIcon, a triangle, was used here before for "diamond" and
// looked nothing like one; Storage's stacked-lines icon was used for
// "cylinder" and looks nothing like the actual rendered shape either).
function DiamondIcon() {
  return <Box sx={{ width: 13, height: 13, border: "2px solid currentColor", transform: "rotate(45deg)" }} />;
}
function StadiumIcon() {
  return <Box sx={{ width: 20, height: 11, border: "2px solid currentColor", borderRadius: "999px" }} />;
}
// Mirrors UniversalShapeNode's own two-layer cylinder rendering — a body
// cap can't be expressed with one border-radius.
function CylinderIcon() {
  return (
    <Box sx={{ width: 15, height: 14, position: "relative" }}>
      <Box sx={{
        position: "absolute", top: "24%", left: 0, right: 0, bottom: 0,
        border: "2px solid currentColor", borderTop: "none",
        borderRadius: "0 0 50% 50% / 0 0 35% 35%",
      }} />
      <Box sx={{
        position: "absolute", top: 0, left: 0, right: 0, height: "46%",
        border: "2px solid currentColor", borderRadius: "50%",
      }} />
    </Box>
  );
}

interface ShapeConfigPanelProps {
  tempData: any;
  setTempData: (data: any) => void;
  textFieldStyle: any;
}

export function ShapeConfigPanel({ tempData, setTempData, textFieldStyle }: ShapeConfigPanelProps) {
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <Typography sx={{ fontSize: 11, color: "text.secondary" }}>
        Shape
      </Typography>
      <ToggleButtonGroup
        size="small"
        exclusive
        fullWidth
        value={tempData.shapeVariant || "rect"}
        onChange={(_, v) => v && setTempData({ ...tempData, shapeVariant: v })}
      >
        <ToggleButton value="rect" title="Rectangle"><CropSquareIcon sx={{ fontSize: 18 }} /></ToggleButton>
        <ToggleButton value="rounded" title="Rounded rectangle"><RoundedCornerIcon sx={{ fontSize: 18 }} /></ToggleButton>
        <ToggleButton value="stadium" title="Stadium / pill (e.g. IP Camera)"><StadiumIcon /></ToggleButton>
        <ToggleButton value="circle" title="Circle"><CircleIcon sx={{ fontSize: 18 }} /></ToggleButton>
        <ToggleButton value="diamond" title="Diamond"><DiamondIcon /></ToggleButton>
        <ToggleButton value="cylinder" title="Cylinder (e.g. Database)"><CylinderIcon /></ToggleButton>
      </ToggleButtonGroup>

      <TextField
        fullWidth size="small" label="Text" multiline minRows={1} maxRows={4}
        placeholder="Text shown in the middle of the shape"
        sx={textFieldStyle}
        value={tempData.text || ""}
        onChange={(e) => setTempData({ ...tempData, text: e.target.value })}
      />

      <Stack direction="row" spacing={2}>
        <ColorSwatchInput
          label="Fill Color"
          value={tempData.fillColor || "#2b2b2b"}
          onChange={(hex) => setTempData({ ...tempData, fillColor: hex })}
        />
        <ColorSwatchInput
          label="Border Color"
          value={tempData.borderColor || "#888888"}
          onChange={(hex) => setTempData({ ...tempData, borderColor: hex })}
        />
        <ColorSwatchInput
          label="Text Color"
          value={tempData.textColor || "#ffffff"}
          onChange={(hex) => setTempData({ ...tempData, textColor: hex })}
        />
      </Stack>

      <Stack direction="row" spacing={2}>
        <TextField
          fullWidth size="small" label="Border Width (px)" type="number" sx={textFieldStyle}
          inputProps={{ min: 0, max: 12 }}
          value={tempData.borderWidth ?? 2}
          onChange={(e) => setTempData({ ...tempData, borderWidth: Math.max(0, parseInt(e.target.value) || 0) })}
        />
        <TextField
          fullWidth size="small" label="Font Size (px)" type="number" sx={textFieldStyle}
          inputProps={{ min: 8, max: 72 }}
          value={parseInt(tempData.fontSize) || 13}
          onChange={(e) => setTempData({ ...tempData, fontSize: `${Math.max(8, parseInt(e.target.value) || 13)}px` })}
        />
        <FormControl fullWidth size="small">
          <InputLabel id="shape-border-style-label">Border Style</InputLabel>
          <Select
            labelId="shape-border-style-label" label="Border Style"
            value={tempData.borderStyle || "solid"}
            onChange={(e) => setTempData({ ...tempData, borderStyle: e.target.value })}
          >
            <MenuItem value="solid">Solid</MenuItem>
            <MenuItem value="dashed">Dashed</MenuItem>
          </Select>
        </FormControl>
      </Stack>

      <Divider sx={{ bgcolor: "#444" }} />

      <Typography sx={{ fontSize: 11, color: "text.secondary" }}>
        Optional — set an IP address to show the same online/offline status dot AI Service/GStream nodes use.
      </Typography>
      <TextField
        fullWidth size="small" label="IP Address (optional)" placeholder="192.168.1.50"
        sx={textFieldStyle}
        value={tempData.ipAddress || ""}
        onChange={(e) => setTempData({ ...tempData, ipAddress: e.target.value })}
      />
    </Stack>
  );
}
