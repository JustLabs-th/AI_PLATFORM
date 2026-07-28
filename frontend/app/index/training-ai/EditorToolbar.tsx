"use client";

// Top-left action bar (Back/Export/Import/Apply/Clear/Run) + top-right
// drawer-toggle button for the SCADA diagram editor. Split out of scada.tsx
// verbatim — purely presentational, all state/handlers passed in as props.
import React from "react";
import { Panel } from "@xyflow/react";
import { Paper, Stack, Button, Divider, IconButton } from "@mui/material";
import {
  Save, SettingsSystemDaydream, Delete, PlayArrow, Add, ArrowBack, Stop,
} from "@mui/icons-material";
import CloudIcon from "@mui/icons-material/Cloud";

interface EditorToolbarProps {
  isRunMode: boolean;
  onBack: () => void;
  onExport: () => void;
  onImport: (event: React.ChangeEvent<HTMLInputElement>) => void;
  onApply: () => void;
  onClear: () => void;
  onToggleRunMode: () => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  // Rendered inline in the SAME row/Paper as the main buttons, after a
  // divider — used to fold the edge-style controls (EdgeStyleToolbarContent)
  // into one continuous toolbar instead of a separate floating panel.
  children?: React.ReactNode;
}

export function EditorToolbar({
  isRunMode, onBack, onExport, onImport, onApply, onClear, onToggleRunMode,
  drawerOpen, onToggleDrawer, children,
}: EditorToolbarProps) {
  return (
    <>
      {/* ── Toolbar Panel (top-left) — แสดงเสมอ ── */}
      <Panel position="top-left">
        <Paper
          elevation={3}
          sx={{
            p: "8px 14px",
            display: "flex",
            alignItems: "center",
            bgcolor: "#000",
            backdropFilter: "blur(8px)",
            border: "1px solid #444",
            borderRadius: 2,
          }}
        >
          <Stack direction="row" spacing={1} alignItems="center">
            <Button
              variant="outlined"
              size="small"
              startIcon={<ArrowBack sx={{ fontSize: 16 }} />}
              onClick={onBack}
              sx={{ color: "#aaa", borderColor: "#444", fontSize: "0.75rem", minWidth: "80px", "&:hover": { borderColor: "#888", color: "#fff" } }}
            >
              Back
            </Button>

            {/* ปุ่มพวกนี้ซ่อนตอน Run Mode */}
            {!isRunMode && (
              <>
                <Divider orientation="vertical" flexItem sx={{ bgcolor: "#555", mx: 0.5, height: "28px" }} />
                <Button
                  variant="contained"
                  size="small"
                  startIcon={<Save sx={{ fontSize: 18 }} />}
                  onClick={onExport}
                  sx={{ bgcolor: "#1976d2", fontSize: "0.75rem", minWidth: "90px", "&:hover": { bgcolor: "#1565c0" } }}
                >
                  Export
                </Button>
                <Button
                  variant="contained"
                  size="small"
                  component="label"
                  startIcon={<CloudIcon sx={{ fontSize: 18 }} />}
                  sx={{ bgcolor: "#388e3c", fontSize: "0.75rem", minWidth: "90px", "&:hover": { bgcolor: "#2e7d32" } }}
                >
                  Import
                  <input type="file" accept=".json" hidden onChange={onImport} />
                </Button>
                <Button
                  variant="contained"
                  size="small"
                  startIcon={<SettingsSystemDaydream sx={{ fontSize: 18 }} />}
                  onClick={onApply}
                  sx={{ bgcolor: "#ff9800", fontSize: "0.75rem", minWidth: "90px", fontWeight: "bold", "&:hover": { bgcolor: "#f57c00" } }}
                >
                  Apply
                </Button>
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<Delete sx={{ fontSize: 18 }} />}
                  onClick={onClear}
                  sx={{ color: "#f44336", borderColor: "#f44336", fontSize: "0.75rem", minWidth: "80px", "&:hover": { borderColor: "#d32f2f", bgcolor: "rgba(244, 67, 54, 0.08)" } }}
                >
                  Clear
                </Button>
              </>
            )}

            <Divider orientation="vertical" flexItem sx={{ bgcolor: "#555", mx: 0.5, height: "28px" }} />

            {/* ── ปุ่ม RUN / STOP ── */}
            <Button
              variant="contained"
              size="small"
              startIcon={isRunMode ? <Stop sx={{ fontSize: 18 }} /> : <PlayArrow sx={{ fontSize: 18 }} />}
              onClick={onToggleRunMode}
              sx={{
                bgcolor: isRunMode ? "#c62828" : "#4caf50",
                fontSize: "0.75rem",
                minWidth: "80px",
                fontWeight: "bold",
                animation: isRunMode ? "runPulse 2s ease-in-out infinite" : "none",
                "@keyframes runPulse": {
                  "0%, 100%": { boxShadow: "0 0 0 0 rgba(198,40,40,0.4)" },
                  "50%":      { boxShadow: "0 0 0 6px rgba(198,40,40,0)" },
                },
                "&:hover": { bgcolor: isRunMode ? "#b71c1c" : "#388e3c" },
              }}
            >
              {isRunMode ? "Stop" : "Run"}
            </Button>

            {children && (
              <>
                <Divider orientation="vertical" flexItem sx={{ bgcolor: "#555", mx: 0.5, height: "28px" }} />
                {children}
              </>
            )}
          </Stack>
        </Paper>
      </Panel>

      {/* ── Drawer Toggle (top-right) — ซ่อนตอน Run Mode ── */}
      {!isRunMode && (
        <Panel position="top-right">
          <IconButton
            onClick={onToggleDrawer}
            sx={{
              color: "#fff",
              bgcolor: drawerOpen ? "rgba(255,255,255,0.08)" : "#ff9800",
              width: 38,
              height: 38,
              borderRadius: "10px",
              border: "1px solid rgba(255,255,255,0.15)",
              transition: "all 0.3s ease",
              "&:hover": { bgcolor: drawerOpen ? "rgba(255,255,255,0.15)" : "#f57c00" },
              "& svg": {
                transition: "transform 0.3s ease",
                transform: drawerOpen ? "rotate(45deg)" : "rotate(0deg)",
              },
            }}
          >
            <Add sx={{ fontSize: 20 }} />
          </IconButton>
        </Panel>
      )}
    </>
  );
}
