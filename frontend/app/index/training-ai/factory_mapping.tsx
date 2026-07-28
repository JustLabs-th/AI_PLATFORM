"use client";

import React, { useCallback, useMemo, useRef, useState, useEffect } from "react";
import { ReactFlow, Background, Node, Edge, NodeTypes, ReactFlowInstance, Panel, useNodesInitialized, useReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import {
  Box, Button, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, Menu, MenuItem, TextField, Tooltip, Typography, Paper, Stack, useTheme
} from "@mui/material";

import Delete from "@mui/icons-material/Delete";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import { useFactoryStore, MarkerData } from "./factoryStore";
import { usePdfBackground } from "./usePdfBackground";
import Loader from "@/components/loader";

// ─── Types ────────────────────────────────────────────────────────────────────

interface ConfigDialogState {
  open: boolean;
  nodeId: string | null;
  projectName: string;
  ipAddress: string;
  location: string;
}

interface ContextMenuState {
  mouseX: number;
  mouseY: number;
  nodeId: string;
}

// ─── Dot Marker Node ──────────────────────────────────────────────────────────

const DotMarkerNode: React.FC<{ data: MarkerData }> = ({ data }) => {
  const configured = Boolean(data.projectName);
  const color = "#ef5350";
  return (
    <Tooltip
      title={configured ? `${data.projectName}  ·  ${data.ipAddress}` : "Right-click to configure"}
      placement="top"
      enterDelay={0}
      leaveDelay={0}
      componentsProps={{
        tooltip: {
          sx: {
            bgcolor: "rgba(0,0,0,0.85)", backdropFilter: "blur(6px)",
            border: "1px solid rgba(255,255,255,0.08)", color: "#e0e0e0",
            fontSize: "11px", borderRadius: "6px", px: 1.5, py: 0.75,
          },
        },
        arrow: { sx: { color: "rgba(0,0,0,0.85)" } },
      }}
    >
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 0.5,
        cursor: "default",
      }}
    >
      <Box
        sx={{
          width: 14,
          height: 14,
          borderRadius: "2px", 
          border: `2px solid ${color}`,
          bgcolor: color,
          boxShadow: `0 0 6px ${color}, 0 0 12px ${color}50`,
          transition: "all 0.2s ease-in-out",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",

          "&:hover": {
            transform: "scale(1.5)",
            boxShadow: `0 0 10px ${color}, 0 0 20px ${color}80`,
          },
        }}
      />
    </Box>
    </Tooltip>
  );
};

// ─── PDF Background Node ──────────────────────────────────────────────────────

interface PdfBgData { dataUrl: string; w: number; h: number; }

const PdfBgNode: React.FC<{ data: PdfBgData }> = ({ data }) => (
  <Box component="img" src={data.dataUrl} draggable={false}
    sx={{ width: data.w, height: data.h, display: "block", userSelect: "none", pointerEvents: "none" }}
  />
);

// ─── Fit-view-when-ready ────────────────────────────────────────────────────
// Waits for ReactFlow to actually measure the PDF background node's real
// width/height before centering — rather than guessing with a fixed number
// of requestAnimationFrame ticks, which is unreliable when the client is a
// remote/slower machine (image decode + ResizeObserver can take longer than
// 1-2 frames, leaving the map pinned top-left).
const FitViewOnReady: React.FC<{ shouldFit: boolean; padding: number }> = ({ shouldFit, padding }) => {
const nodesInitialized = useNodesInitialized();
const { fitView } = useReactFlow();
const firedRef = useRef(false);

useEffect(() => {
  if (!shouldFit) { firedRef.current = false; return; }
  if (nodesInitialized && !firedRef.current) {
    firedRef.current = true;
    fitView({ padding, duration: 0 });
  }
}, [shouldFit, nodesInitialized, fitView, padding]);

  return null;
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

const PDF_URL = "/factory/SRT-Layout.pdf";
const newId = () => `m-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`;
const defaultDialog: ConfigDialogState = {
  open: false, nodeId: null, projectName: "", ipAddress: "", location: "",
};

// ─── Component ────────────────────────────────────────────────────────────────

const FactoryMapping: React.FC = () => {
  const { markers, hydrate, addMarker, updateMarker, removeMarker } = useFactoryStore();
  const [rfInstance, setRfInstance] = useState<ReactFlowInstance<Node, Edge> | null>(null);
  const [dialog, setDialog]         = useState<ConfigDialogState>(defaultDialog);
  const [ctxMenu, setCtxMenu]       = useState<ContextMenuState | null>(null);
  const wrapperRef                  = useRef<HTMLDivElement>(null);
  const theme                       = useTheme();

  useEffect(() => { hydrate(); }, [hydrate]);

  const { dataUrl, width: pdfW, height: pdfH, loading: pdfLoading } =
    usePdfBackground(PDF_URL, 2);

  // ── resize: recenter using the already-initialized instance ─────────────
useEffect(() => {
  if (!rfInstance) return;
  const onResize = () => rfInstance.fitView({ padding: -0.1, duration: 0 });
  window.addEventListener("resize", onResize);
  return () => window.removeEventListener("resize", onResize);
}, [rfInstance]);

  const nodeTypes = useMemo<NodeTypes>(
    () => ({
      marker: DotMarkerNode as NodeTypes[string],
      pdfBg:  PdfBgNode    as NodeTypes[string],
    }),
    []
  );

  // ── Pane click → place marker ─────────────────────────────────────────────
  const onPaneClick = useCallback(
    (e: React.MouseEvent) => {
      if (!rfInstance) return;
      const pos = rfInstance.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      addMarker({ id: newId(), position: pos, data: { label: "", projectName: "", ipAddress: "", location: "" } });
    },
    [rfInstance, addMarker]
  );

  // ── Right-click marker ────────────────────────────────────────────────────
  const onNodeContextMenu = useCallback((e: React.MouseEvent, node: Node) => {
    e.preventDefault();
    setCtxMenu({ mouseX: e.clientX, mouseY: e.clientY, nodeId: node.id });
  }, []);

  const closeMenu = () => setCtxMenu(null);

  const openDialog = useCallback(() => {
    if (!ctxMenu) return;
    const m = markers.find((x) => x.id === ctxMenu.nodeId);
    if (!m) return;
    setDialog({
      open: true, nodeId: ctxMenu.nodeId,
      projectName: m.data.projectName,
      ipAddress:   m.data.ipAddress,
      location:    m.data.location || "",
    });
    closeMenu();
  }, [ctxMenu, markers]);

  const handleSave = () => {
    if (!dialog.nodeId) return;
    updateMarker(dialog.nodeId, {
      projectName: dialog.projectName,
      ipAddress:   dialog.ipAddress,
      location:    dialog.location,
    });
    setDialog(defaultDialog);
  };

  const handleDelete = useCallback(() => {
    if (!ctxMenu) return;
    removeMarker(ctxMenu.nodeId);
    closeMenu();
  }, [ctxMenu, removeMarker]);

  // ── Build nodes ───────────────────────────────────────────────────────────
  const bgNodes: Node[] = dataUrl
    ? [{ id: "bg", type: "pdfBg", position: { x: 0, y: 0 },
        data: { dataUrl, w: pdfW, h: pdfH },
        draggable: false, selectable: false, focusable: false, zIndex: -1 }]
    : [];

  const markerNodes: Node[] = markers.map((m) => (({
    id: m.id,
    type: "marker",
    position: m.position,
    data: m.data as any,
    zIndex: 10
  }) as Node));

  const allNodes = [...bgNodes, ...markerNodes];

  return (
    <Box sx={{ width: "100%", height: "100vh", display: "flex" }}>
      {pdfLoading && <Loader />}

      {pdfLoading ? (
        <Box ref={wrapperRef} sx={{
          width: "100%", height: "100%",
          display: "flex", alignItems: "center", justifyContent: "center",
          color: "text.secondary",
        }}>
          Loading map factory...
        </Box>
      ) : (
        <Box ref={wrapperRef} sx={{ width: "100%", height: "100%", position: "relative" }}>
          <ReactFlow
            nodes={allNodes}
            edges={[]}
            nodeTypes={nodeTypes}
            onInit={(instance: ReactFlowInstance<Node, Edge>) => setRfInstance(instance)}
            onPaneClick={onPaneClick}
            onNodeContextMenu={onNodeContextMenu}
            minZoom={0.1}
            maxZoom={6}
            deleteKeyCode={null}
            style={{ background: theme.palette.mode === "dark" ? "#111111" : "#ffffff" }}
            proOptions={{ hideAttribution: true }}
          >
            <FitViewOnReady shouldFit={!pdfLoading && !!dataUrl} padding={-0.1} />
            <Background color="#222" gap={30} size={1} />
            <Panel position="top-left">
              <Paper elevation={3} sx={{
                p: "8px 14px", display: "flex", alignItems: "center",
                bgcolor: theme.palette.mode === "dark" ? "#000" : "#ccc",
                backdropFilter: "blur(8px)",
              }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="caption" sx={{ color: "#fff", fontWeight: 600, fontSize: "0.75rem" }}>
                    {markers.length} Marker Pointer AI in Factory
                  </Typography>
                </Stack>
              </Paper>
            </Panel>
          </ReactFlow>
        </Box>
      )}

      {/* ── Context Menu ── */}
      <Menu
        open={Boolean(ctxMenu)}
        onClose={closeMenu}
        anchorReference="anchorPosition"
        anchorPosition={ctxMenu ? { top: ctxMenu.mouseY, left: ctxMenu.mouseX } : undefined}
        PaperProps={{
          sx: {
            minWidth: 180, bgcolor: "background.paper", backgroundImage: "none",
            border: "1px solid",
            borderColor: (t) => t.palette.mode === "dark" ? "divider" : "grey.200",
            boxShadow: (t) => t.shadows[t.palette.mode === "dark" ? 10 : 3],
          },
        }}
      >
        <MenuItem onClick={openDialog}
          sx={{ py: 1.2, "&:hover": { bgcolor: (t) => `rgba(${t.palette.primary.main}, 0.08)` } }}>
          <EditOutlinedIcon fontSize="small" sx={{ mr: 1 }} />
          <Typography variant="body2" sx={{ color: "text.primary", fontWeight: 500 }}>
            Configure Marker
          </Typography>
        </MenuItem>

        <Divider sx={{ opacity: 0.6 }} />

        <MenuItem onClick={handleDelete}
          sx={{ py: 1.2, color: "error.main", "&:hover": { bgcolor: (t) => `rgba(${t.palette.error.main}, 0.08)` } }}>
          <Delete fontSize="small" sx={{ mr: 1 }} />
          <Typography variant="body2" sx={{ fontWeight: 500 }}>Delete Marker</Typography>
        </MenuItem>
      </Menu>

      {/* ── Config Dialog ── */}
      <Dialog
        open={dialog.open}
        onClose={() => setDialog(defaultDialog)}
        maxWidth="xs" fullWidth
        PaperProps={{
          sx: {
            bgcolor: "background.paper", backgroundImage: "none",
            border: "1px solid", borderColor: "divider", borderRadius: 2,
            boxShadow: (t) => t.palette.mode === "dark" ? 24 : 3,
          },
        }}
      >
        <DialogTitle sx={{ pb: 1, fontWeight: 700, color: "text.primary" }}>
          Configure Marker
        </DialogTitle>

        <Divider sx={{ opacity: (t) => t.palette.mode === "dark" ? 1 : 0.1 }} />

        <DialogContent sx={{ pt: 2.5, display: "flex", flexDirection: "column", gap: 3 }}>
          <TextField
            label="Project Name" size="small" fullWidth autoFocus
            value={dialog.projectName}
            onChange={(e) => setDialog((p) => ({ ...p, projectName: e.target.value }))}
            helperText="The name must match the project name created in the AI SCADA MAPPING page."
            FormHelperTextProps={{ sx: { color: "text.secondary", opacity: 0.8 } }}
          />
          <TextField
            label="IP Address" size="small" fullWidth
            placeholder="e.g. 192.168.1.100"
            value={dialog.ipAddress}
            onChange={(e) => setDialog((p) => ({ ...p, ipAddress: e.target.value }))}
          />
          <TextField
            label="Location" size="small" fullWidth
            placeholder="e.g. Building A, Floor 2"
            value={dialog.location}
            onChange={(e) => setDialog((p) => ({ ...p, location: e.target.value }))}
            helperText="Physical location of the equipment"
            FormHelperTextProps={{ sx: { color: "text.secondary", opacity: 0.8 } }}
          />
        </DialogContent>

        <DialogActions sx={{ px: 3, pb: 2.5, gap: 1 }}>
          <Button
            onClick={() => setDialog(defaultDialog)}
            color="error" variant="outlined" size="small"
            sx={{ borderColor: (t) => t.palette.mode === "light" ? "error.light" : "error.main" }}
          >
            Cancel
          </Button>
          <Button onClick={handleSave} variant="contained" color="primary" disableElevation size="small">
            Save
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default FactoryMapping;