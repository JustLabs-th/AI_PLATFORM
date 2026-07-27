"use client";

import React, { useMemo, useState, useEffect, useCallback, useRef } from "react";
import {
  ReactFlow,
  Background,
  Node,
  NodeTypes,
  useReactFlow,
  useNodesInitialized,
  ReactFlowProvider,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Box,
  Card,
  Fade,
  Tooltip,
  Typography,
  useTheme,
} from "@mui/material";
import { useFactoryStore, MarkerData } from "../training-ai/factoryStore";
import { usePdfBackground } from "../training-ai/usePdfBackground";
import Loader from "@/components/loader";
import { keyframes } from "@mui/system";
// ─── Types ────────────────────────────────────────────────────────────────────
interface FactoryMappingViewProps {
  onSelectProject: (projectName: string) => void;
  /** ip → online status — computed from already-loaded diagram nodes, no extra fetch needed */
  ipOnlineMap: Record<string, boolean | null>;
}

interface ViewMarkerData extends MarkerData {
  onSelect: (id: string) => void;
  isSelected: boolean;
  onSelectProject?: (projectName: string) => void;
  online: boolean | null;
}

interface PdfBgData {
  dataUrl: string;
  w: number;
  h: number;
}

// ─── View Dot Marker Node ─────────────────────────────────────────────────────
const ViewDotMarkerNode: React.FC<{ id: string; data: ViewMarkerData }> = ({ id, data }) => {
  const { online } = data;
  const hasIp = !!data.ipAddress?.trim();
  const dotPulse = keyframes`
    0% {
      transform: scale(1);
      opacity: 0.8;
    }
    70% {
      /* ขยายออกไปแค่พอประมาณ ไม่ให้กว้างเกินไป */
      transform: scale(1.6); 
      opacity: 0.3;
    }
    100% {
      transform: scale(1.8);
      opacity: 0;
    }
  `;
  // มี IP: เขียว/แดงเสมอ | ไม่มี IP: เทา
  const color = !hasIp
    ? "#757575"
    : online === true
    ? "#4caf50"
    : "#f44336";

  const tooltipText = (
    <Box>
      {data.location && (
        <Typography sx={{ fontSize: "11px", fontWeight: 700, color: "#fff", mt: 0.3 }}>
          {data.location}
        </Typography>
      )}
      <Typography sx={{ fontSize: "11px", fontWeight: 700, color: "#bbb" }}>
        {data.projectName}
      </Typography>
      <Typography sx={{ fontSize: "11px", fontWeight: 700, color: "#fff" }}>
        {data.ipAddress || "-"}
        <Box
          component="span"
          sx={{
            ml: 1,
            fontSize: "11px",
            fontWeight: 400,
            color: online === null ? "#888" : online ? "#66bb6a" : "#ef5350",
          }}
        >
          {online === true ? "● Online" : online === false ? "● Offline" : "● No data"}
        </Box>
      </Typography>
    </Box>
  );

  return (
    <Tooltip
      title={tooltipText}
      arrow
      placement="top"
      enterDelay={0}
      leaveDelay={0}
      componentsProps={{
        tooltip: {
          sx: {
            bgcolor: "rgba(0, 0, 0, 0.85)",
            backdropFilter: "blur(6px)",
            border: "1px solid rgba(255,255,255,0.08)",
            color: "#e0e0e0",
            fontSize: "11px",
            borderRadius: "6px",
            px: 1.5,
            py: 0.75,
          },
        },
        arrow: { sx: { color: "rgba(0, 0, 0, 0.85)" } },
      }}
    >
      <Box
        onClick={(e) => {
          e.stopPropagation();
          data.onSelect(id);
          if (data.projectName && data.onSelectProject) {
            data.onSelectProject(data.projectName);
          }
        }}
        sx={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 0.5,
          cursor: "pointer",
          pointerEvents: "all",
          position: "relative",
        }}
      >
        {/* ripple square */}
      <Box
        sx={{
          position: "absolute",
          top: "50%",
          left: "50%",
          marginLeft: "-7px", // (width 14 / 2)
          marginTop: "-7px",  // (height 14 / 2)
          width: 14,
          height: 14,
          borderRadius: "2px",
          border: `2px solid ${color}`,
          pointerEvents: "none", 
          transformOrigin: "center", 
          animation: `${dotPulse} 1.6s ease-out infinite`,
        }}
      />
        {/* square marker */}
        <Box
          sx={{
            width: 12,
            height: 12,
            borderRadius: "2px",
            border: `2px solid ${color}`,
            bgcolor: color,
            boxShadow: `0 0 6px ${color}, 0 0 12px ${color}50`,
            transition: "all 0.2s ease-in-out",
            zIndex: 2,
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
const PdfBgNode: React.FC<{ data: PdfBgData }> = ({ data }) => (
  <Box
    component="img"
    src={data.dataUrl}
    draggable={false}
    sx={{
      width: data.w,
      height: data.h,
      display: "block",
      userSelect: "none",
      pointerEvents: "none",
    }}
  />
);

const PDF_URL = "/factory/SRT-Layout.pdf";

// ─── Main content ─────────────────────────────────────────────────────────────
const FactoryMappingContent: React.FC<FactoryMappingViewProps> = ({
  onSelectProject,
  ipOnlineMap,
}) => {
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const { markers, hydrate } = useFactoryStore();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { fitView } = useReactFlow();
  const nodesInitialized = useNodesInitialized();
  const firedInitialFitRef = useRef(false);

  useEffect(() => { hydrate(); }, [hydrate]);

  const { dataUrl, width: pdfW, height: pdfH, loading: pdfLoading } =
    usePdfBackground(PDF_URL, 2);

  // Wait for ReactFlow to actually measure the PDF background node before
  // centering — a fixed requestAnimationFrame guess is unreliable when the
  // client is a remote/slower machine (image decode can outlast 1 frame,
  // leaving the map pinned top-left instead of centered).
  useEffect(() => {
    if (pdfLoading || !dataUrl) {
      firedInitialFitRef.current = false;
      return;
    }
    if (nodesInitialized && !firedInitialFitRef.current) {
      firedInitialFitRef.current = true;
      fitView({ padding: -0.2, duration: 0 });
    }
  }, [pdfLoading, dataUrl, nodesInitialized, fitView]);

  useEffect(() => {
    const onResize = () => {
      requestAnimationFrame(() => {
        fitView({ padding: 0.05, duration: 0 });
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [fitView]);

  const handleSelect = useCallback((id: string) => {
    setSelectedId((prev) => (prev === id ? null : id));
  }, []);

  const nodeTypes = useMemo<NodeTypes>(
    () => ({ marker: ViewDotMarkerNode, pdfBg: PdfBgNode }),
    []
  );

  const allNodes = useMemo(() => {
    const nodes: Node[] = [];
    if (dataUrl) {
      nodes.push({
        id: "bg",
        type: "pdfBg",
        position: { x: 0, y: 0 },
        data: { dataUrl, w: pdfW, h: pdfH },
        draggable: false,
        selectable: false,
        zIndex: -1,
      });
    }

    const markerNodes = markers.map((m) => {
      const ip = (m.data as any)?.ipAddress?.trim() as string | undefined;
      // ดึง online จาก ipOnlineMap ที่ parent โหลดไว้แล้ว — ไม่ fetch ใหม่
      const online: boolean | null = ip ? (ip in ipOnlineMap ? ipOnlineMap[ip] : false) : null;

      return {
        id: m.id,
        type: "marker",
        position: m.position,
        data: {
          ...m.data,
          onSelect: handleSelect,
          isSelected: m.id === selectedId,
          onSelectProject,
          online,
        },
        draggable: false,
        zIndex: 10,
      };
    });

    return [...nodes, ...markerNodes];
  }, [dataUrl, pdfW, pdfH, markers, selectedId, handleSelect, onSelectProject, ipOnlineMap]);

  const selectedMarker = markers.find((m) => m.id === selectedId);

  if (pdfLoading) return <Loader />;

  return (
    <Box sx={{ width: "100%", height: "100%", position: "relative", bgcolor: isDark ? "#111" : "#eef0f2" }}>
      <ReactFlow
        nodes={allNodes}
        nodeTypes={nodeTypes}
        minZoom={0.05}
        maxZoom={1.5}
        selectionOnDrag={false}
        zoomOnScroll={true}
        elementsSelectable={false}
        style={{ width: "100%", height: "100%" }}
        colorMode={theme.palette.mode}
        proOptions={{ hideAttribution: true }}
      >
        <Background color={isDark ? "#222" : "#ccc"} gap={30} size={1} />
        <Fade in={!!selectedMarker}>
          <Card
            sx={{
              position: "absolute",
              top: { xs: 8, sm: 16 },
              right: { xs: 8, sm: 16 },
              width: { xs: "calc(100% - 16px)", sm: 280 },
              bgcolor: isDark ? "rgba(26,26,26,0.95)" : "rgba(255,255,255,0.95)",
              backdropFilter: "blur(8px)",
              border: isDark ? "1px solid #333" : "1px solid #ddd",
              zIndex: 50,
            }}
          />
        </Fade>
      </ReactFlow>
    </Box>
  );
};

const FactoryMappingView: React.FC<FactoryMappingViewProps> = ({ onSelectProject, ipOnlineMap }) => (
  <Box sx={{ width: "100%", height: "100%" }}>
    <ReactFlowProvider>
      <FactoryMappingContent onSelectProject={onSelectProject} ipOnlineMap={ipOnlineMap} />
    </ReactFlowProvider>
  </Box>
);

export default FactoryMappingView;
