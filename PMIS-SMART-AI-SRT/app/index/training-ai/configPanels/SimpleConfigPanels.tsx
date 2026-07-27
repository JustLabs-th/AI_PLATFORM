"use client";

// Config dialog bodies for node types simple enough to just be a few
// TextFields — grouped into one file (rather than one file each) since each
// is only a handful of lines. Split out of scada.tsx verbatim, no behavior
// change. All take the same (tempData, setTempData, textFieldStyle) shape.
import React from "react";
import { Stack, TextField, Typography, Select, MenuItem, InputLabel, FormControl } from "@mui/material";
import { ColorSwatchInput } from "@/components/ColorSwatchInput";

interface SimplePanelProps {
  tempData: any;
  setTempData: (data: any) => void;
  textFieldStyle: any;
}

export function TextNodeConfigPanel({ tempData, setTempData, textFieldStyle }: SimplePanelProps) {
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <TextField fullWidth size="small" label="Text Content" sx={textFieldStyle} value={tempData.text || ""} onChange={(e) => setTempData({ ...tempData, text: e.target.value })} />
      <Stack direction="row" spacing={2}>
        <TextField fullWidth size="small" label="Font Size (px)" sx={textFieldStyle} value={tempData.fontSize || ""} onChange={(e) => setTempData({ ...tempData, fontSize: e.target.value })} />
        <TextField fullWidth size="small" label="Text Color (Hex)" sx={textFieldStyle} value={tempData.color || ""} onChange={(e) => setTempData({ ...tempData, color: e.target.value })} />
      </Stack>
    </Stack>
  );
}

export function ZoneGroupConfigPanel({ tempData, setTempData, textFieldStyle }: SimplePanelProps) {
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <TextField fullWidth size="small" label="Label Name" sx={textFieldStyle} value={tempData.label || ""} onChange={(e) => setTempData({ ...tempData, label: e.target.value })} />
      <TextField fullWidth size="small" label="Theme Color (Hex)" sx={textFieldStyle} value={tempData.color || ""} onChange={(e) => setTempData({ ...tempData, color: e.target.value })} />
    </Stack>
  );
}

export function WebServerConfigPanel({ tempData, setTempData, textFieldStyle }: SimplePanelProps) {
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <TextField fullWidth size="small" label="Server IP Address" placeholder="192.168.1.100" sx={textFieldStyle} value={tempData.ipAddress || ""} onChange={(e) => setTempData({ ...tempData, ipAddress: e.target.value })} />
      <TextField fullWidth size="small" label="Port" placeholder="8000" sx={textFieldStyle} value={tempData.port || ""} onChange={(e) => setTempData({ ...tempData, port: e.target.value })} />
    </Stack>
  );
}

export function TagConfigPanel({ tempData, setTempData, textFieldStyle }: SimplePanelProps) {
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <Typography variant="subtitle2" sx={{ color: "warning.main" }}>Tracking Tag Properties</Typography>
      <TextField fullWidth size="small" label="Track Number (ID)" sx={textFieldStyle} value={tempData.trackNumber || ""} onChange={(e) => setTempData({ ...tempData, trackNumber: e.target.value })} />
      <TextField fullWidth size="small" label="Tag Label (Name)" sx={textFieldStyle} value={tempData.label || ""} onChange={(e) => setTempData({ ...tempData, label: e.target.value })} />
      <TextField fullWidth size="small" label="Theme Color" sx={textFieldStyle} value={tempData.color || "#fbc02d"} onChange={(e) => setTempData({ ...tempData, color: e.target.value })} />
    </Stack>
  );
}

export function PrecisionMfgConfigPanel({ tempData, setTempData, textFieldStyle }: SimplePanelProps) {
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <TextField fullWidth size="small" label="PLC IP-Address" placeholder="10.10.10.10" sx={textFieldStyle} value={tempData.plcAddress || ""} onChange={(e) => setTempData({ ...tempData, plcAddress: e.target.value })} />
      <TextField fullWidth size="small" label="PLC Port" sx={textFieldStyle} value={tempData.plcPort || ""} onChange={(e) => setTempData({ ...tempData, plcPort: e.target.value })} />
      <TextField fullWidth size="small" label="Serial machine number" placeholder="001-016.008.D10380" sx={textFieldStyle} value={tempData.machineName || ""} onChange={(e) => setTempData({ ...tempData, machineName: e.target.value })} />
    </Stack>
  );
}

export function LineConfigPanel({ tempData, setTempData, textFieldStyle }: SimplePanelProps) {
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <ColorSwatchInput
        label="Color"
        value={tempData.color || "#555555"}
        onChange={(hex) => setTempData({ ...tempData, color: hex })}
      />
      <Stack direction="row" spacing={2}>
        <TextField
          fullWidth size="small" label="Thickness (px)" type="number" sx={textFieldStyle}
          inputProps={{ min: 1, max: 40 }}
          value={tempData.thickness ?? 3}
          onChange={(e) => setTempData({ ...tempData, thickness: Math.max(1, parseInt(e.target.value) || 1) })}
        />
        <FormControl fullWidth size="small">
          <InputLabel id="line-border-style-label">Line Style</InputLabel>
          <Select
            labelId="line-border-style-label" label="Line Style"
            value={tempData.borderStyle || "solid"}
            onChange={(e) => setTempData({ ...tempData, borderStyle: e.target.value })}
          >
            <MenuItem value="solid">Solid</MenuItem>
            <MenuItem value="dashed">Dashed</MenuItem>
          </Select>
        </FormControl>
      </Stack>
      <TextField fullWidth size="small" label="Rotation (deg)" type="number" sx={textFieldStyle} value={tempData.rotation || 0} onChange={(e) => setTempData({ ...tempData, rotation: parseInt(e.target.value) || 0 })} />
    </Stack>
  );
}

export function RackServerConfigPanel({ tempData, setTempData, textFieldStyle }: SimplePanelProps) {
  return (
    <Stack spacing={2} sx={{ mt: 1 }}>
      <TextField fullWidth size="small" label="Rack Name" sx={textFieldStyle} value={tempData.rackName || ""} onChange={(e) => setTempData({ ...tempData, rackName: e.target.value })} />
    </Stack>
  );
}
