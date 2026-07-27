"use client";

// Small color-swatch button wrapping the native <input type="color">.
// Clicking it opens the browser/OS's own color picker (on Windows/Chrome
// this IS the classic "Colors" dialog with the RGB sliders + hex field) —
// no custom color-picker UI needed.
import React, { useEffect, useRef, useState } from "react";
import { Box, Typography } from "@mui/material";

interface ColorSwatchInputProps {
  label: string;
  value: string;
  onChange: (hex: string) => void;
  // Just the swatch, no label/hex text underneath — for tight spots like the
  // edge style toolbar where every extra pixel of width matters.
  compact?: boolean;
  size?: number;
}

export function ColorSwatchInput({ label, value, onChange, compact = false, size = 34 }: ColorSwatchInputProps) {
  // The native color picker fires its input/onChange event continuously
  // (once per pixel of drag inside the picker's own gradient/hue UI) — every
  // one of those was calling setTempData() on the PARENT (scada.tsx's giant
  // state), which re-renders the whole editor incl. the ReactFlow canvas
  // with hundreds of nodes, causing visible stutter while dragging.
  // Fix: keep an instant LOCAL preview (cheap — only this small swatch
  // re-renders), and throttle what actually reaches the parent to once per
  // animation frame, collapsing many rapid events into one state update.
  const [localValue, setLocalValue] = useState(value);
  const rafRef = useRef<number | null>(null);
  const pendingRef = useRef<string | null>(null);

  useEffect(() => {
    setLocalValue(value);
  }, [value]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const handleInput = (hex: string) => {
    setLocalValue(hex); // instant, local-only — no parent re-render
    pendingRef.current = hex;
    if (rafRef.current) return; // a flush is already scheduled for this frame
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      if (pendingRef.current !== null) onChange(pendingRef.current);
    });
  };

  const swatch = (
    <Box
      component="label"
      title={compact ? `${label ? label + ": " : ""}${localValue}` : undefined}
      sx={{
        width: size, height: size, borderRadius: "8px", flexShrink: 0, cursor: "pointer",
        border: "1px solid rgba(255,255,255,0.25)", bgcolor: localValue, position: "relative",
        overflow: "hidden",
      }}
    >
      <input
        type="color"
        value={localValue}
        onChange={(e) => handleInput(e.target.value)}
        style={{
          position: "absolute", inset: 0, width: "100%", height: "100%",
          opacity: 0, cursor: "pointer", border: "none", padding: 0,
        }}
      />
    </Box>
  );

  if (compact) return swatch;

  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
      {swatch}
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>{label}</Typography>
        <Typography sx={{ fontSize: "0.78rem", fontFamily: "monospace" }}>{localValue}</Typography>
      </Box>
    </Box>
  );
}
