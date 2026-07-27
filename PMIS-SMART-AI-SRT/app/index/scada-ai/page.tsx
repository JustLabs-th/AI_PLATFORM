"use client";

import React, { useEffect, useState, useCallback, useRef } from "react";
import { ReactFlow, Edge, Node, ReactFlowInstance } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import ProtectedRoute from "../../../components/ProtectedRoute";
import { Box, Typography, useTheme, Button, Stack } from "@mui/material";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import Loader from "@/components/loader";
import CloudIcon from "@mui/icons-material/Cloud";
import LinkedCameraIcon from "@mui/icons-material/LinkedCamera";
import { Storage, Memory, BugReport } from "@mui/icons-material";
import PrecisionManufacturingIcon from "@mui/icons-material/PrecisionManufacturing";
import FullscreenIcon from "@mui/icons-material/Fullscreen";
import { IconButton } from "@mui/material";
import {
  UniversalTagNode, UniversalLineNode, UniversalGroupNode,
  UniversalTextNode, UniversalZoneNode, UniversalRackServerNode,
  UniversalBaseNode, MqttBrokerNode, UniversalValveNode, UniversalShapeNode
} from "../node/page";
import FactoryMappingView from "./factory_view";
import { useFactoryStore } from "../training-ai/factoryStore";
import { getAuthHeaders } from "../../callback/index";
import { useFullscreenPage, useLayoutFullscreen, useNoPaddingPage } from "@/components/LayoutFullscreenContext";
import MenuIcon from "@mui/icons-material/Menu";;
import FullscreenExitIcon from "@mui/icons-material/FullscreenExit";
// ─── Node Types ────────────────────────────────────────────────────────────────

// ทุก node type ถูกห่อด้วย React.memo — ตอนลาก/pan/zoom canvas ที่มีหลาย diagram รวมกัน
// (หลายร้อย node) ReactFlow เอง re-render ค่อนข้างถี่ระหว่าง interaction แต่ node ส่วนใหญ่
// (data reference เดิม เพราะยังไม่ถึงรอบ health poll ถัดไป) ไม่จำเป็นต้อง re-render ตามเลย
// ถ้าไม่ memo ทุก icon SVG ในทุก node จะถูกวาดใหม่ทุกครั้งที่มีการขยับ ทำให้กระตุก
const ServiceAiNode = React.memo((props: any) => {
  const isOnline = props.data.isOnline;
  const hasIp = !!props.data?.ipAddress;
  // มี IP: converting (model กำลังแปลง .pt→.engine บนเครื่อง) = ฟ้า, online = เขียว,
  // offline/unknown = แดง | ไม่มี IP: เทา
  const statusColor = !hasIp ? "#757575"
    : props.data?.healthStatus === "converting" ? "#2196f3"
    : isOnline === true ? "#4caf50"
    : "#f44336";
  return (
    <UniversalBaseNode {...props} icon={Memory} color={statusColor} type="serviceAi" isViewMode={true}>
      <Typography sx={{ fontSize: "8px", textAlign: "center", whiteSpace: "nowrap",
        bgcolor: "rgba(0,0,0,0.6)", px: 0.5, mt: 0.5, borderRadius: "2px" }}>
        {props.data.modelName || ""}
      </Typography>
    </UniversalBaseNode>
  );
});
ServiceAiNode.displayName = "ServiceAiNode";

const GstreamNode = React.memo((props: any) => {
  const isOnline = props.data.isOnline;
  const hasIp = !!props.data?.ip;
  // มี IP: green=online, red=offline/unknown | ไม่มี IP: gray
  const statusColor = !hasIp ? "#757575"
    : isOnline === true ? "#4caf50"
    : "#f44336";
  return (
    <Box sx={{ transform: "scale(0.8)", transformOrigin: "center center",
      display: "flex", flexDirection: "column", alignItems: "center",
      pointerEvents: "auto", position: "relative", zIndex: 10 }}>
      <UniversalBaseNode {...props} icon={LinkedCameraIcon} color={statusColor} type="gstream" isViewMode={true}>
        <Typography sx={{ fontSize: "10px", color: statusColor, textAlign: "center",
          mt: 0.5, fontWeight: "bold" }}>
          {props.data.cameraName || ""}
        </Typography>
      </UniversalBaseNode>
    </Box>
  );
});
GstreamNode.displayName = "GstreamNode";

const LineNodeView     = React.memo((props: any) => <UniversalLineNode     {...props} isViewMode={true} />);
const GroupNodeView    = React.memo((props: any) => <UniversalGroupNode    {...props} isViewMode={true} />);
const TextNodeView     = React.memo((props: any) => <UniversalTextNode     {...props} isViewMode={true} />);
const ZoneNodeView     = React.memo((props: any) => <UniversalZoneNode     {...props} isViewMode={true} />);
const TagNodeView      = React.memo((props: any) => <UniversalTagNode      {...props} isViewMode={true} />);
const RackServerView   = React.memo((props: any) => <UniversalRackServerNode {...props} isViewMode={true} />);
const WebServerView    = React.memo((props: any) => <UniversalBaseNode {...props} icon={CloudIcon} color="#00e5ff" type="webServer" isViewMode={true} />);
const DatabaseView     = React.memo((props: any) => <UniversalBaseNode {...props} icon={Storage} color="#888" type="database" isViewMode={true} />);
const DebugView        = React.memo((props: any) => <UniversalBaseNode {...props} icon={BugReport} color="#888" type="debug" isViewMode={true} />);
const PrecisionMfgView = React.memo((props: any) => <UniversalBaseNode {...props} icon={PrecisionManufacturingIcon} color="#888" type="precisionMfg" isViewMode={true} />);
const MqttBrokerView   = React.memo((props: any) => <MqttBrokerNode {...props} isViewMode={true} />);
const ValveView        = React.memo((props: any) => <UniversalValveNode {...props} isViewMode={true} />);
const ShapeNodeView    = React.memo((props: any) => <UniversalShapeNode {...props} isViewMode={true} />);

const nodeTypes = {
  lineNode:     LineNodeView,
  groupNode:    GroupNodeView,
  textNode:     TextNodeView,
  zoneNode:     ZoneNodeView,
  tagNode:      TagNodeView,
  rackServer:   RackServerView,
  webServer:    WebServerView,
  database:     DatabaseView,
  debug:        DebugView,
  precisionMfg: PrecisionMfgView,
  serviceAi:    ServiceAiNode,
  gstream:      GstreamNode,
  mqttBroker:   MqttBrokerView,
  shapeNode:    ShapeNodeView,
  "valve-twoway": ValveView,
  "valve-gate":   ValveView,
};

export { nodeTypes as viewModeNodeTypes };

// ─── Helper: apply health เข้า nodes array ────────────────────────────────────
// nodes ที่ไม่มีใน health → isOnline: null (gray) เหมือน run mode ของ training-ai

function applyHealthToNodes(
  nodes: Node[],
  health: Record<string, boolean>,
  // Additive on top of `health` — see /api/scada-health's comment for why
  // this stays a separate map instead of changing `health`'s shape. Only
  // consulted for serviceAi (the only node type that can be mid-model-
  // conversion); every other branch below is untouched.
  statusMap: Record<string, string> = {},
): Node[] {
  return nodes.map((node) => {
    // zoneNode และ groupNode ต้องไม่รับ click ใน view mode เพื่อให้ nodes ข้างใต้คลิกได้
    if (node.type === "zoneNode" || node.type === "groupNode") {
      return {
        ...node,
        selectable: false,
        draggable:  false,
        style: { ...node.style, pointerEvents: "none" },
      };
    }
    if (node.type === "serviceAi") {
      const hasIp = !!node.data?.ipAddress;
      // ไม่มี IP → เทา | มี IP: อยู่ใน health → ใช้ค่า | ไม่อยู่ → false (แดง)
      const newOnline = !hasIp ? null : node.id in health ? health[node.id] : false;
      const newStatus = hasIp ? (statusMap[node.id] || null) : null;
      if (node.data.isOnline === newOnline && node.data.healthStatus === newStatus) return node;
      return { ...node, data: { ...node.data, isOnline: newOnline, healthStatus: newStatus } };
    }
    if (node.type === "gstream") {
      const hasIp = !!node.data?.ip;
      const newOnline = !hasIp ? null : node.id in health ? health[node.id] : false;
      if (node.data.isOnline === newOnline) return node;
      return { ...node, data: { ...node.data, isOnline: newOnline } };
    }
    if (node.type === "shapeNode") {
      // Generic drawing shape — it isn't a real device, so nothing ever
      // reports a health row keyed by ITS OWN id (unlike serviceAi/gstream,
      // whose devices phone home under their own node id — "node.id in
      // health" would always be false here, permanently red). Same fix as
      // tagNode's plain-IP branch below: find whichever real device node in
      // this diagram has the SAME IP and borrow its already-polled status.
      const ip = (node.data?.ipAddress as string | undefined)?.trim();
      if (!ip) {
        if (node.data.isOnline === null) return node;
        return { ...node, data: { ...node.data, isOnline: null } };
      }
      const matchDevice = nodes.find(
        (n) => (n.type === "serviceAi" && n.data?.ipAddress === ip) ||
               (n.type === "gstream" && n.data?.ip === ip)
      );
      const newOnline = !matchDevice ? false
        : matchDevice.id in health ? health[matchDevice.id] : false;
      if (node.data.isOnline === newOnline) return node;
      return { ...node, data: { ...node.data, isOnline: newOnline } };
    }
    if (node.type === "tagNode") {
      const trackNumber = node.data?.trackNumber as string | undefined;
      if (!trackNumber) {
        if (node.data.isOnline === null) return node;
        return { ...node, data: { ...node.data, isOnline: null } };
      }
      // ใช้ prefix ของ tagNode เอง (all-view: "Proj__", single-view: "") เพื่อ scope ให้ตรง diagram เดียวกัน
      const sepIdx = node.id.indexOf("__");
      const nodePrefix = sepIdx > -1 ? node.id.slice(0, sepIdx + 2) : "";
      const hashIdx = trackNumber.indexOf(" #");
      if (hashIdx > -1) {
        // "Area Name #ip" → find gstream by IP within same diagram
        const cameraIp = trackNumber.slice(hashIdx + 2);
        const matchGstream = nodes.find(
          (n) => n.type === "gstream" &&
                 n.data?.ip === cameraIp &&
                 (nodePrefix ? n.id.startsWith(nodePrefix) : !n.id.includes("__"))
        );
        const newOnline = !matchGstream?.data?.ip ? null
          : matchGstream.id in health ? health[matchGstream.id] : false;
        if (node.data.isOnline === newOnline) return node;
        return { ...node, data: { ...node.data, isOnline: newOnline } };
      } else {
        // plain IP → find serviceAi by ipAddress (ค้นทุก diagram เพราะ serviceAi IP ไม่ซ้ำกัน)
        const matchServiceAi = nodes.find(
          (n) => n.type === "serviceAi" && n.data?.ipAddress === trackNumber
        );
        const newOnline = !matchServiceAi?.data?.ipAddress ? null
          : matchServiceAi.id in health ? health[matchServiceAi.id] : false;
        if (node.data.isOnline === newOnline) return node;
        return { ...node, data: { ...node.data, isOnline: newOnline } };
      }
    }
    return node;
  });
}

// ─── Build nodes/edges ─────────────────────────────────────────────────────────

function buildNodesEdges(
  data: any,
  offsetX = 0,
  offsetY = 0,
  projectName = "",
  showTitle = false,
): { nodes: Node[]; edges: Edge[] } {
  if (!data.nodes || !data.edges) return { nodes: [], edges: [] };

  const nodesArray: any[] = data.nodes;
  const edgesArray: any[] = data.edges;

  let minX = Infinity, minY = Infinity, maxX = -Infinity;
  nodesArray.forEach((n: any) => {
    const x = n.position?.x ?? 0;
    const y = n.position?.y ?? 0;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
  });
  if (minX === Infinity) return { nodes: [], edges: [] };

  const centerX = (maxX - minX) / 2;

  const gstreamToAI: Record<string, string> = {};
  const aiConnections: Record<string, string[]> = {};
  const tagToAI: Record<string, string> = {};

  edgesArray.forEach((edge: any) => {
    const src = nodesArray.find((n: any) => n.id === edge.source);
    const tgt = nodesArray.find((n: any) => n.id === edge.target);
    if (!src || !tgt) return;
    let gNode: any = null, aiNode: any = null;
    if (src.type === "gstream" && tgt.type === "serviceAi") { gNode = src; aiNode = tgt; }
    if (tgt.type === "gstream" && src.type === "serviceAi") { gNode = tgt; aiNode = src; }
    if (gNode && aiNode) {
      const aiIp = aiNode.data?.ipAddress || "";
      if (aiIp) {
        gstreamToAI[gNode.id] = aiIp;
        if (!aiConnections[aiNode.id]) aiConnections[aiNode.id] = [];
        if (gNode.data?.ip) aiConnections[aiNode.id].push(gNode.data.ip);
      }
    }
  });

  nodesArray.forEach((node: any) => {
    if (node.type === "tagNode" && node.data?.trackNumber) {
      const trackNum = node.data.trackNumber as string;
      const hashIdx = trackNum.indexOf(" #");
      if (hashIdx > -1) {
        const cameraIp = trackNum.slice(hashIdx + 2);
        const mg = nodesArray.find((n: any) => n.type === "gstream" && n.data?.ip === cameraIp);
        if (mg) tagToAI[node.id] = gstreamToAI[mg.id];
      } else {
        tagToAI[node.id] = trackNum;
      }
    }
  });

  const finalNodes: Node[] = nodesArray.map((node: any) => {
    const newPos = {
      x: (node.position?.x - minX) + offsetX,
      y: (node.position?.y - minY) + offsetY,
    };
    const base = { ...node, position: newPos, draggable: false };
    if (node.type === "serviceAi")
      return { ...base, data: { ...node.data, gstreamIps: aiConnections[node.id] || [] } };
    if (node.type === "gstream")
      return { ...base, data: { ...node.data, connectedServiceAI: gstreamToAI[node.id] || null } };
    if (node.type === "tagNode")
      return { ...base, data: { ...node.data, connectedServiceAI: tagToAI[node.id] || null } };
    return base;
  });

  if (showTitle && projectName) {
    finalNodes.push({
      id: `${projectName}__TITLE`,
      type: "textNode",
      position: { x: centerX + offsetX, y: offsetY - 60 },
      draggable: false,
      data: {
        text: projectName.replace(/_/g, " ").toUpperCase(),
        fontSize: "22px",
        color: "#00e5ff",
      },
    });
  }

  const finalEdges: Edge[] = edgesArray.map((edge: Edge) => ({
    ...edge,
    // Was unconditionally "step" here, silently discarding whatever curve
    // type (Round/Straight/Bezier) was actually set in the editor — every
    // edge rendered as sharp right-angle bends in view mode regardless of
    // what was configured. Only fall back to "step" for edges saved before
    // the edge-type toolbar existed (no type at all).
    type: edge.type || "step",
  }));

  return { nodes: finalNodes, edges: finalEdges };
}

// ─── SSE Hook: diagram change signal ────────────────────────────────────────────
// Fires onChange() whenever the PMIS_SMART_DIAGRAM table changes (Apply/Save, Copy,
// department-move, or Delete on training-ai) — lets the live view refetch
// without a manual page reload. The very first message is just the initial
// snapshot, not a change, so it's swallowed.

function useDiagramChangeStream(onChange: () => void) {
  const onChangeRef = useRef(onChange);
  useEffect(() => { onChangeRef.current = onChange; }, [onChange]);

  useEffect(() => {
    const lastSigRef = { current: null as string | null };
    const es = new EventSource("/api/scada-files-stream");
    es.onmessage = (event) => {
      const sig = event.data;
      if (lastSigRef.current === null) {
        lastSigRef.current = sig;
        return;
      }
      if (sig !== lastSigRef.current) {
        lastSigRef.current = sig;
        onChangeRef.current();
      }
    };
    return () => es.close();
  }, []);
}

// ─── SSE Hook ──────────────────────────────────────────────────────────────────

function useHealthStream(
  projectName: string | null,
  onUpdate: (health: Record<string, boolean>, status: Record<string, string>) => void,
) {
  const onUpdateRef = useRef(onUpdate);
  useEffect(() => { onUpdateRef.current = onUpdate; }, [onUpdate]);

  useEffect(() => {
    if (!projectName) return;
    const safeName = projectName.trim().replace(/\s+/g, "_");
    const es = new EventSource(
      `/api/scada-health-stream?project=${encodeURIComponent(safeName)}`
    );
    es.onmessage = (event) => {
      try {
        const { health, status } = JSON.parse(event.data);
        onUpdateRef.current(health || {}, status || {});
      } catch {}
    };
    return () => es.close();
  }, [projectName]);
}

// ─── Main Component ────────────────────────────────────────────────────────────

// หน้านี้ล็อค theme เป็น dark เสมอ ไม่อิงตาม theme ของทั้งแอป
const forcedDarkTheme = createTheme({ palette: { mode: "dark" } });

const AiVisionScada = () => {
  const mode = "dark" as const;
  const isDark = true;
  const [nodes, setNodes]     = useState<Node[]>([]);
  const [edges, setEdges]     = useState<Edge[]>([]);
  const [loading, setLoading] = useState(false);
  const [currentTime, setCurrentTime] = useState(new Date());
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Sidebar stays visible by default (was a kiosk-mode screen that hid it
  // automatically — now the user must explicitly hit the fullscreen button).
  // While native browser fullscreen is active, hide it too so the diagram
  // canvas actually fills the whole screen instead of leaving the sidebar
  // floating over the fullscreened viewport.
  useFullscreenPage(isFullscreen);
  // เนื้อหาชิดขอบเสมอ ไม่ว่า sidebar จะโชว์อยู่หรือไม่ (ต่างจาก forceFullscreen ที่ผูก
  // กับการซ่อน/โชว์ sidebar โดยตรง) — กัน IndexShell เติม px/py ให้ตอน sidebar โชว์กลับมา
  // หลังกด ESC ซึ่งจะทำให้เห็นช่องว่างรอบๆ canvas สีดำ
  useNoPaddingPage(true);
  const { forceFullscreen } = useLayoutFullscreen();

  // ── ReactFlow instance ref — used to re-fit the viewport on sidebar
  // toggle WITHOUT remounting the whole tree (see effect below). With many
  // diagrams merged into one "all view" canvas, a full remount on every ESC
  // press was destroying + rebuilding hundreds of DOM nodes, which is what
  // caused the visible stutter and, during that brief unmount, the black
  // background box measuring a stale/zero size before ReactFlow re-created
  // its container.
  const rfInstanceRef = useRef<ReactFlowInstance | null>(null);
  useEffect(() => {
    // ให้ main content Box (ml เปลี่ยนตาม sidebar) reflow ก่อน แล้วค่อย fitView ใหม่
    // ไม่ remount ReactFlow เลย ทำให้เร็วขึ้นมากตอนมีหลาย diagram รวมกันใน all view
    const raf = requestAnimationFrame(() => {
      rfInstanceRef.current?.fitView({ padding: 0.15, duration: 200 });
    });
    return () => cancelAnimationFrame(raf);
  }, [forceFullscreen]);
  const [viewState, setViewState] = useState<"all" | null | string>("all");

  // ── Single-Line Diagram drill-down ────────────────────────────────────────
  // Clicking an AI Service node (serviceAi type — the ones with an ipAddress,
  // e.g. "Container CE JP6") isolates the canvas down to just that node's own
  // 1-hop neighborhood (its direct edges — parent gateway + child cameras),
  // matching a single-line diagram's "expand this branch" interaction. Plain
  // boxes (webServer, database, valve, generic JETSON label nodes, etc.) have
  // no click handler at all — only serviceAi nodes are ever isolatable.
  const [isolatedNodeId, setIsolatedNodeId] = useState<string | null>(null);
  // NOTE: isolation is reset explicitly at every navigation call site below
  // (navigateToDiagram / handleStatusClick / handleSelectProject / "ALL MIMIC
  // DIAGRAM") instead of a blanket useEffect on `viewState` — the landing
  // menu's per-service branch needs to land directly on an already-isolated
  // view (jump straight to one group's cameras), which a viewState-keyed
  // effect would immediately stomp back to null on the same navigation.

  // Re-fit the viewport whenever isolation toggles — nodes/edges swap but
  // ReactFlow doesn't remount (same `key={viewState}`), so its own `fitView`
  // prop (mount-only) never re-runs on its own.
  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      rfInstanceRef.current?.fitView({ padding: 0.15, duration: 200 });
    });
    return () => cancelAnimationFrame(raf);
  }, [isolatedNodeId]);

  // ── Landing menu (shown first, before any diagram loads) ─────────────────
  // A lightweight department → diagram-name picker, grouped by each
  // diagram's own `process` field (already exists on ScadaFile — no schema
  // change needed). Currently no diagram has more than one distinct process
  // set, so this renders as a single group; multiple departments will
  // naturally lay out side by side once that data exists.
  const [showLandingMenu, setShowLandingMenu] = useState(true);
  const [menuDiagrams, setMenuDiagrams] = useState<{ name: string; process?: string | null }[]>([]);
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch("/api/scada-files", { headers: getAuthHeaders() });
        const data = await res.json();
        if (Array.isArray(data)) setMenuDiagrams(data);
      } catch {
        // best-effort — menu just shows the "ALL MIMIC DIAGRAM" option if this fails
      }
    })();
  }, []);
  const menuGroups = React.useMemo(() => {
    const groups = new Map<string, { name: string; process?: string | null }[]>();
    for (const d of menuDiagrams) {
      const key = d.process?.trim() || "All Departments";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(d);
    }
    return Array.from(groups.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [menuDiagrams]);

  const currentProjectHealthRef = useRef<Record<string, boolean>>({});
  const [healthData, setHealthData] = useState<Record<string, boolean>>({});
  const healthDataRef = useRef<Record<string, boolean>>({});
  useEffect(() => { healthDataRef.current = healthData; }, [healthData]);
  // Parallel to healthData/currentProjectHealthRef above, same shape/update
  // pattern — see /api/scada-health's comment for why this stays a separate
  // map instead of changing healthData's boolean shape.
  const currentProjectStatusRef = useRef<Record<string, string>>({});
  const [healthStatusData, setHealthStatusData] = useState<Record<string, string>>({});

  const { hydrate } = useFactoryStore();
  useEffect(() => { hydrate(); }, [hydrate]);

  useEffect(() => {
    const t = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    // isFullscreen ที่นี่คุมแค่ real browser Fullscreen API (ซ่อน address bar สำหรับจอ
    // kiosk) เท่านั้น — sidebar ของแอปเองตอนนี้โชว์ตลอด ไม่เกี่ยวกับ state นี้แล้ว
    // ถ้า browser ยังค้าง fullscreenElement จากหน้าก่อน (SPA navigation ไม่ exit
    // fullscreen ให้อัตโนมัติ) ให้เคลียร์ทิ้งตอน mount
    if (document.fullscreenElement) document.exitFullscreen();
    setIsFullscreen(false);

    const onChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      // ออกจาก fullscreen ตอนออกจากหน้านี้ ไม่ให้ค้างไปหน้าอื่น
      if (document.fullscreenElement) document.exitFullscreen();
    };
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen();
    else document.exitFullscreen();
  };

const isLoadingRef = useRef(false);
  // ── โหลด diagram ทั้งหมด + health พร้อมกัน ────────────────────────────────
const loadAllDiagrams = useCallback(async () => {
  setLoading(true);
  setNodes([]);
  setEdges([]);
  isLoadingRef.current = true;
  try {
    // Bulk-fetch every diagram's content + health in one round trip instead
    // of 1 (list) + 2×N (load + health per diagram) — /api/scada-files,
    // /api/scada-load, /api/scada-health stay untouched for every other
    // consumer (single-project view below, training-ai's editor, health SSE).
    const bulkRes = await fetch("/api/scada-files-bulk", { headers: getAuthHeaders() });
    const bulk: { diagrams: { name: string; nodes: any; edges: any; health: Record<string, boolean>; status?: Record<string, string> }[] } =
      await bulkRes.json();
    const bulkDiagrams = Array.isArray(bulk?.diagrams) ? bulk.diagrams : [];
    if (bulkDiagrams.length === 0) return;

    const COLS = 3;
    const GAP  = 25;
    const allHealth: Record<string, boolean> = {};
    const allStatus: Record<string, string> = {};
    let mergedNodes: Node[] = [];
    let mergedEdges: Edge[] = [];

    // ── Pass 1: build ทุก diagram ที่ offset 0,0 เพื่อรู้ขนาดจริง
    type DiagramInfo = {
      safeName: string;
      name: string;
      rawHealth: Record<string, boolean>;
      rawStatus: Record<string, string>;
      nodes: Node[];
      edges: Edge[];
      w: number;
      h: number;
    };
    const diagrams: DiagramInfo[] = [];

    bulkDiagrams.forEach((d) => {
      const name = String(d.name || "").replace(/\.json$/i, "");
      const safeName = name.trim().replace(/\s+/g, "_");
      const { nodes: n, edges: e } = buildNodesEdges({ nodes: d.nodes, edges: d.edges }, 0, 0, name, true);
      if (n.length === 0) return;
      const xs = n.map(nd => nd.position.x);
      const ys = n.map(nd => nd.position.y);
      const w = Math.max(...xs) - Math.min(...xs) + 200;
      const h = Math.max(...ys) - Math.min(...ys) + 200;
      diagrams.push({ safeName, name, rawHealth: d.health || {}, rawStatus: d.status || {}, nodes: n, edges: e, w, h });
    });

    // ── Pass 2: คำนวณ col/row offsets จากขนาดจริง
    const rowCount = Math.ceil(diagrams.length / COLS);
    const colWidths  = Array(COLS).fill(0) as number[];
    const rowHeights = Array(rowCount).fill(0) as number[];

    diagrams.forEach((d, idx) => {
      const col = idx % COLS;
      const row = Math.floor(idx / COLS);
      if (d.w > colWidths[col])   colWidths[col]   = d.w;
      if (d.h > rowHeights[row])  rowHeights[row]  = d.h;
    });

    const colOffsets = [0];
    for (let c = 1; c < COLS; c++)
      colOffsets[c] = colOffsets[c - 1] + colWidths[c - 1] + GAP;

    const rowOffsets = [0];
    for (let r = 1; r < rowCount; r++)
      rowOffsets[r] = rowOffsets[r - 1] + rowHeights[r - 1] + GAP;

    // ── Pass 3: shift nodes ตาม offset จริง + debug bbox + prefix
    diagrams.forEach((d, idx) => {
      const col = idx % COLS;
      const row = Math.floor(idx / COLS);
      const offsetX = colOffsets[col];
      const offsetY = rowOffsets[row];

      const shiftedNodes: Node[] = d.nodes.map(nd => ({
        ...nd,
        position: { x: nd.position.x + offsetX, y: nd.position.y + offsetY },
      }));

      // DEBUG bbox
/*       const xs = shiftedNodes.map(nd => nd.position.x);
      const ys = shiftedNodes.map(nd => nd.position.y);
      shiftedNodes.push({
        id: `${d.safeName}__DEBUG_BBOX`,
        type: "group",
        position: { x: Math.min(...xs) - 10, y: Math.min(...ys) - 80 },
        draggable: false, selectable: false, data: {},
        style: {
          width:  Math.max(...xs) - Math.min(...xs) + 220,
          height: Math.max(...ys) - Math.min(...ys) + 300,
          border: "2px solid red",
          background: "transparent",
          pointerEvents: "none",
          zIndex: -1,
        },
      } as Node); */

      const nodesWithHealth = applyHealthToNodes(shiftedNodes, d.rawHealth, d.rawStatus);
      const prefixedNodes = nodesWithHealth.map(node => ({
        ...node, id: `${d.safeName}__${node.id}`,
      }));
      const prefixedEdges = d.edges.map(edge => ({
        ...edge,
        id:     `${d.safeName}__${edge.id}`,
        source: `${d.safeName}__${edge.source}`,
        target: `${d.safeName}__${edge.target}`,
      }));

      Object.entries(d.rawHealth).forEach(([k, v]) => {
        allHealth[`${d.safeName}__${k}`] = v;
      });
      Object.entries(d.rawStatus).forEach(([k, v]) => {
        allStatus[`${d.safeName}__${k}`] = v;
      });

      mergedNodes = [...mergedNodes, ...prefixedNodes];
      mergedEdges = [...mergedEdges, ...prefixedEdges];
    });

    healthDataRef.current = allHealth;
    setHealthData(allHealth);
    setHealthStatusData(allStatus);
    setNodes(mergedNodes);
    setEdges(mergedEdges);
    isLoadingRef.current = false;
  } catch (err) {
    console.error("[loadAllDiagrams] Error:", err);
  } finally {
    setLoading(false);
  }
}, []);
  // ── โหลด diagram เดี่ยว ───────────────────────────────────────────────────
  const loadSingleDiagram = useCallback(async (projectName: string) => {
    setLoading(true);
    setNodes([]);
    setEdges([]);
    currentProjectHealthRef.current = {};
    currentProjectStatusRef.current = {};

    try {
      const safeName = projectName.trim().replace(/\s+/g, "_");

      const [diagramRes, healthRes] = await Promise.all([
        fetch(`/api/scada-load?name=${encodeURIComponent(safeName)}`, { headers: getAuthHeaders() }),
        fetch(`/api/scada-health?project=${encodeURIComponent(safeName)}`),
      ]);

      if (!diagramRes.ok) throw new Error("Load failed");

      const data = await diagramRes.json();
      const { health, status }: { health: Record<string, boolean>; status: Record<string, string> } =
        healthRes.ok ? await healthRes.json() : { health: {}, status: {} };

      const { nodes: n, edges: e } = buildNodesEdges(data, 0, 0, safeName, false);

      const nodesWithHealth = applyHealthToNodes(n, health, status);

      currentProjectHealthRef.current = health;
      currentProjectStatusRef.current = status;
      setHealthData(prev => ({ ...prev, ...health }));
      setHealthStatusData(prev => ({ ...prev, ...status }));
      setNodes(nodesWithHealth);
      setEdges(e);
    } catch (err) {
      console.error("[loadSingleDiagram]", err);
    } finally {
      setLoading(false);
    }
  }, []);

  // ── trigger load เมื่อ viewState เปลี่ยน ──────────────────────────────────
  // Skipped while the landing menu is still showing — no point bulk-loading
  // every diagram (or polling health below) before the user has even picked
  // a department/diagram/"ALL MIMIC DIAGRAM".
  useEffect(() => {
    if (showLandingMenu) return;
    if (viewState === "all") loadAllDiagrams();
    else if (viewState) loadSingleDiagram(viewState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewState, showLandingMenu]);

  // ── SSE handler สำหรับ project เดี่ยว ────────────────────────────────────
  const handleHealthUpdate = useCallback((health: Record<string, boolean>, status: Record<string, string>) => {
    if (Object.keys(health).length === 0 && Object.keys(status).length === 0) return;
    currentProjectHealthRef.current = { ...currentProjectHealthRef.current, ...health };
    currentProjectStatusRef.current = { ...currentProjectStatusRef.current, ...status };
    setHealthData(prev => ({ ...prev, ...health }));
    setHealthStatusData(prev => ({ ...prev, ...status }));
    setNodes((nds) => {
      if (nds.length === 0) return nds;
      return applyHealthToNodes(nds, currentProjectHealthRef.current, currentProjectStatusRef.current);
    });
  }, []);

  useHealthStream(
    typeof viewState === "string" && viewState !== "all" ? viewState : null,
    handleHealthUpdate,
  );

  // ── Realtime: reload diagram(s) whenever training-ai applies/copies/moves/deletes ──
  useDiagramChangeStream(
    useCallback(() => {
      if (viewState === "all") loadAllDiagrams();
      else if (viewState) loadSingleDiagram(viewState);
    }, [viewState, loadAllDiagrams, loadSingleDiagram]),
  );

  // ── Polling สำหรับ "all" ──────────────────────────────────────────────────
  useEffect(() => {
    if (viewState !== "all" || showLandingMenu) return;

    const pollAll = async () => {
      try {
        // One bulk-health request instead of 1 (list) + N (per-diagram) —
        // health is grouped by PROJECT_NAME server-side already.
        const res = await fetch("/api/scada-health-bulk");
        if (!res.ok) return;
        const byProject: Record<string, { health: Record<string, boolean>; status: Record<string, string> }> =
          await res.json().catch(() => ({}));

        const allHealth: Record<string, boolean> = {};
        const allStatus: Record<string, string> = {};
        Object.entries(byProject).forEach(([safeName, entry]) => {
          Object.entries(entry.health || {}).forEach(([k, v]) => {
            allHealth[`${safeName}__${k}`] = v;
          });
          Object.entries(entry.status || {}).forEach(([k, v]) => {
            allStatus[`${safeName}__${k}`] = v;
          });
        });

        if (Object.keys(allHealth).length > 0 || Object.keys(allStatus).length > 0) {
          setHealthData(prev => ({ ...prev, ...allHealth }));
          setHealthStatusData(prev => ({ ...prev, ...allStatus }));
          setNodes(nds => nds.length === 0 ? nds : applyHealthToNodes(nds, allHealth, allStatus));
        }
      } catch (err) {
        console.error("[pollAll]", err);
      }
    };

    pollAll();
    const interval = setInterval(pollAll, 15000);
    return () => clearInterval(interval);
  }, [viewState, showLandingMenu]);


  // ── IP → online map ที่ compute จาก nodes ที่โหลดไว้แล้ว ─────────────────
  // ใช้ส่งให้ FactoryMappingView โดยตรง ไม่ต้อง fetch ใหม่
  const ipOnlineMap = React.useMemo(() => {
    const map: Record<string, boolean | null> = {};
    for (const node of nodes) {
      if (node.type === "serviceAi") {
        const ip = (node.data?.ipAddress as string | undefined)?.trim();
        if (ip) map[ip] = (node.data?.isOnline as boolean | null) ?? null;
      }
      if (node.type === "gstream") {
        const ip = (node.data?.ip as string | undefined)?.trim();
        if (ip) map[ip] = (node.data?.isOnline as boolean | null) ?? null;
      }
    }
    return map;
  }, [nodes]);

  // ── Nodes/edges actually handed to ReactFlow ─────────────────────────────
  // Not isolated: every node as-is, but with a pointer cursor + click affordance
  // added only to serviceAi nodes (the only ones the click handler below acts on).
  // Isolated: just the clicked serviceAi node + everyone directly wired to it —
  // its 1-hop neighborhood via `edges`, e.g. a "Container CE JP6" node's parent
  // gateway node above it and the camera nodes hanging off it below (see MPC 3 /
  // MPC 4 groups) — exactly the "single line" this node belongs to.
  const { displayNodes, displayEdges } = React.useMemo(() => {
    const styledNodes: Node[] = nodes.map(n => ({
      ...n,
      style: { ...n.style, cursor: n.type === "serviceAi" ? "pointer" : "default" } as React.CSSProperties,
      // data.onNodeClick is an opt-in override UniversalBaseNode checks before its
      // default "open Node Information JSON dialog" click behavior (see node/page.tsx)
      // — only attached here, to serviceAi nodes, so every other node type (including
      // serviceAi nodes viewed anywhere outside this page) is completely unaffected.
      data: n.type === "serviceAi"
        ? { ...n.data, onNodeClick: () => setIsolatedNodeId(prev => prev === n.id ? null : n.id) }
        : n.data,
    }));
    if (!isolatedNodeId) return { displayNodes: styledNodes, displayEdges: edges };

    const neighborIds = new Set<string>([isolatedNodeId]);
    const groupEdges = edges.filter(e => {
      const touches = e.source === isolatedNodeId || e.target === isolatedNodeId;
      if (touches) { neighborIds.add(e.source); neighborIds.add(e.target); }
      return touches;
    });
    return {
      displayNodes: styledNodes.filter(n => neighborIds.has(n.id)),
      displayEdges: groupEdges,
    };
  }, [nodes, edges, isolatedNodeId]);

  // ── Navigation ─────────────────────────────────────────────────────────────
  const handleStatusClick = () => {
    setIsolatedNodeId(null);
    setViewState((v) => (v === null ? "all" : null));
  };

  const handleSelectProject = useCallback((name: string) => {
    setIsolatedNodeId(null);
    setViewState(name.trim().replace(/\s+/g, "_"));
  }, []);

  // Enters a diagram, optionally landing already-isolated on one AI Service
  // group (used by the landing menu's per-service branch below) instead of
  // the full merged canvas.
  const navigateToDiagram = useCallback((rawName: string, isolateNodeId?: string) => {
    setIsolatedNodeId(isolateNodeId ?? null);
    setViewState(rawName);
    setShowLandingMenu(false);
  }, []);

  // ── Landing menu: per-diagram AI Service branches (Single-Line Diagram) ──
  // Every diagram button always shows its own AI Service groups (serviceAi
  // nodes, identified by ipAddress) branching straight off it — no click-to-
  // expand step. Clicking a group jumps directly into that diagram already
  // isolated to just that group (see navigateToDiagram/isolatedNodeId);
  // clicking the diagram's own button still opens the full, unfiltered
  // diagram. Fetched once for every diagram in one shot (same bulk endpoint
  // the merged "all view" canvas uses) instead of per-click.
  interface ExpandedGroup { id: string; label: string; }
  const [diagramGroupsMap, setDiagramGroupsMap] = useState<Record<string, ExpandedGroup[]>>({});
  const [menuTransform, setMenuTransform] = useState({ x: 0, y: 0, scale: 1 });
  const menuDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [isMenuDragging, setIsMenuDragging] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const menuContentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showLandingMenu || menuGroups.length === 0) return;
    const raf = requestAnimationFrame(() => {
      const container = menuContainerRef.current;
      const content = menuContentRef.current;
      if (!container || !content) return;
      const naturalWidth = content.scrollWidth;
      const naturalHeight = content.scrollHeight;
      if (naturalWidth === 0 || naturalHeight === 0) return;
      const { width: cw, height: ch } = container.getBoundingClientRect();
      const fitScale = Math.min(cw / naturalWidth, ch / naturalHeight, 1) * 0.95;
      setMenuTransform({ x: 0, y: 0, scale: Math.max(0.15, fitScale) });
    });
    return () => cancelAnimationFrame(raf);
  }, [menuGroups, diagramGroupsMap, showLandingMenu]);

  const handleMenuWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    setMenuTransform((prev) => {
      const delta = -e.deltaY * 0.001;
      const newScale = Math.min(2.5, Math.max(0.3, prev.scale + delta * prev.scale));
      return { ...prev, scale: newScale };
    });
  }, []);

  const handleMenuMouseDown = useCallback((e: React.MouseEvent) => {
    menuDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: menuTransform.x,
      origY: menuTransform.y,
    };
    setIsMenuDragging(true);
  }, [menuTransform.x, menuTransform.y]);

  const handleMenuMouseMove = useCallback((e: React.MouseEvent) => {
    const drag = menuDragRef.current;
    if (!drag) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const newX = drag.origX + dx;
    const newY = drag.origY + dy;
    setMenuTransform((prev) => ({ ...prev, x: newX, y: newY }));
  }, []);

  const handleMenuMouseUp = useCallback(() => {
    menuDragRef.current = null;
    setIsMenuDragging(false);
  }, []);

  useEffect(() => {
    if (!showLandingMenu) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/scada-files-bulk", { headers: getAuthHeaders() });
        const bulk: { diagrams: { name: string; nodes: any; edges: any }[] } = await res.json();
        const map: Record<string, ExpandedGroup[]> = {};
        (bulk?.diagrams ?? []).forEach(d => {
          const rawName = String(d.name || "").replace(/\.json$/i, "");
          const { nodes: n } = buildNodesEdges({ nodes: d.nodes, edges: d.edges }, 0, 0, rawName, true);
          map[rawName] = n
            .filter(nd => nd.type === "serviceAi")
            .map(nd => ({ id: nd.id, label: ((nd.data as any)?.ipAddress as string | undefined) || nd.id }));
        });
        if (!cancelled) setDiagramGroupsMap(map);
      } catch (err) {
        console.error("[diagramGroupsMap]", err);
      }
    })();
    return () => { cancelled = true; };
  }, [showLandingMenu]);

  // ── Render ─────────────────────────────────────────────────────────────────
  // Sidebar always visible now (see useFullscreenPage(false) above) — just
  // ProtectedRoute (auth-gate) directly, no fullscreen-mode wrapper toggling.

  const bangkokTime = currentTime.toLocaleString("en-US", {
    timeZone: "Asia/Bangkok",
    month: "short", day: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true,
  });

  const statusLabel =
    viewState === "all" ? "SYSTEM STATUS: OPERATIONAL" :
    viewState === null  ? "← BACK TO MIMIC DIAGRAMS"   :
    `▶ ${viewState.replace(/_/g, " ")}`;

  return (
    <ProtectedRoute requireSystemAdmin>
    <ThemeProvider theme={forcedDarkTheme}>
      {loading && <Loader />}
      <Box sx={{ width: "100%", height: "100%", minHeight: "100vh", bgcolor: "#121212",
        position: "relative", overflow: "hidden" }}>

      {showLandingMenu ? (
        <Box
          ref={menuContainerRef}
          onWheel={handleMenuWheel} onMouseDown={handleMenuMouseDown}
          onMouseMove={handleMenuMouseMove} onMouseUp={handleMenuMouseUp}
          onMouseLeave={handleMenuMouseUp}
          sx={{ width:"100%", height:"100vh", overflow:"hidden", position:"relative",
                cursor: isMenuDragging ? "grabbing" : "grab" }}>
          <Box
            ref={menuContentRef}
            sx={{
              display: "flex", flexDirection: "column", alignItems: "center", p: 4,
              transform: `translate(${menuTransform.x}px, ${menuTransform.y}px) scale(${menuTransform.scale})`,
              transformOrigin: "top center",
              transition: isMenuDragging ? "none" : "transform 0.05s linear",
              willChange: "transform",
            }}>

            {/* Title ลอยเหนือกลุ่ม column ทั้งหมดครั้งเดียว ไม่ซ้ำต่อ department */}
            <Typography
              sx={{
                textAlign: "center",
                color: "#00e5ff",
                fontWeight: 700,
                fontSize: "1.3rem",
                letterSpacing: 1,
                mb: 4,
              }}
            >
              SINGLE-LINE PMIS-SMART-AI-SRT DIAGRAM
            </Typography>

            <Box sx={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "center", alignItems: "flex-start" }}>
              {menuGroups.length === 0 ? (
                <Typography sx={{ color: "rgba(255,255,255,0.4)" }}>No diagrams saved yet.</Typography>
              ) : (
                menuGroups.map(([dept, diagrams], idx) => {
                  // retroBoxSx เป็นจุดเดียวที่ทุกปุ่ม/กล่องในเมนูนี้เรียกใช้ — ล็อก height,
                  // กัน text wrap (nowrap + ellipsis), จัดกึ่งกลางด้วย flex, และล็อก
                  // flexShrink:0 ไว้เป็นค่า default ตรงนี้เลย เพื่อให้ทุกกล่อง (ไม่ว่าจะมี
                  // ข้อความยาว/สั้น/ไม่มีเลย) มีขนาดเท่ากันเป๊ะเสมอ โดยไม่ต้องไปเติม
                  // flexShrink ทีละจุดอีกต่อไป
                  const retroBoxSx = (extra?: object) => ({
                    appearance: "none",
                    outline: "none",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    boxSizing: "border-box" as const,
                    m: 0,
                    flexShrink: 0,
                    width: 260,
                    height: 40,
                    minWidth: 260,
                    borderRadius: 0,
                    borderStyle: "solid",
                    borderWidth: "2px",
                    background: "#9e9e9e",
                    borderTopColor: "#dfdfdf",    // Highlight (สีสว่างด้านบน-ซ้าย)
                    borderLeftColor: "#dfdfdf",
                    borderBottomColor: "#404040", // Shadow (สีเข้มด้านล่าง-ขวา)
                    borderRightColor: "#404040",
                    color: "#000000",
                    fontWeight: 700,
                    fontSize: "0.8rem",
                    fontFamily: '"Tahoma", "MS Sans Serif", sans-serif',
                    textAlign: "center" as const,
                    textTransform: "none" as const,
                    letterSpacing: 0.3,
                    whiteSpace: "nowrap" as const,
                    overflow: "hidden" as const,
                    textOverflow: "ellipsis" as const,
                    px: 1.5,
                    boxShadow: "inset 1px 1px 0 #dfdfdf, inset -1px -1px 0 #808080",
                    ...extra,
                  });
                  // Reserve the full 260px button width and center the actual red line
                  // within it — needed now that the column below uses alignItems:
                  // "flex-start" (not "center"), so a bare 2px-wide box would otherwise
                  // just sit flush at the column's left edge instead of under the buttons.

                  const connector = (
                    <Box sx={{ width: 260, display: "flex", justifyContent: "center" }}>
                      <Box sx={{ width: "2px", height: 22, bgcolor: "#ff0000" }} />
                    </Box>
                  );
                  const grayConnector = connector;
                  const column = (
                    <Box key={dept} sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
                      <Box sx={retroBoxSx({})}>
                        {dept.toUpperCase()}
                      </Box>
                      {connector}
                      <Box
                        component="button"
                        type="button"
                        onClick={() => { setViewState("all"); setShowLandingMenu(false); }}
                        sx={retroBoxSx({
                          cursor: "pointer",
                          background: "#008080",        // ทีลคลาสสิกแบบ Win95 SCADA
                          color: "#ffffff",              // ตัวหนังสือขาวให้อ่านง่ายบนพื้นเข้ม
                          textShadow: "1px 1px 0 rgba(0,0,0,0.4)", // เพิ่มความคมชัดแบบ retro
                          borderTopColor: "#40c0c0",     // Highlight โทนทีลสว่าง
                          borderLeftColor: "#40c0c0",
                          borderBottomColor: "#003030",  // Shadow โทนทีลเข้ม
                          borderRightColor: "#003030",
                          boxShadow: "inset 1px 1px 0 #40c0c0, inset -1px -1px 0 #003030",
                          "&:hover": {
                            background: "#009999", // สว่างขึ้นเล็กน้อยตอน Hover
                          },
                          "&:active": {
                            background: "#004a4a", // กดแล้วมืดลง ให้ฟีลลิ่งปุ่มจม
                            borderTopColor: "#002020",     // สลับ highlight/shadow ตอนกด
                            borderLeftColor: "#002020",
                            borderBottomColor: "#60d0d0",
                            borderRightColor: "#60d0d0",
                            boxShadow: "inset 1px 1px 0 #002020, inset -1px -1px 0 #60d0d0",
                          },
                        })}
                      >
                        ALL MIMIC DIAGRAM
                      </Box>
                      {diagrams.length === 0 ? (
                        // Nothing at all under this department yet — keep the original
                        // 10 empty placeholder slots.
                        Array.from({ length: 10 }).map((_, slotIdx) => (
                          <React.Fragment key={`empty-${slotIdx}`}>
                            {grayConnector}
                            <Box
                              sx={retroBoxSx({
                                background: "linear-gradient(180deg, #3a3a3a 0%, #2a2a2a 45%, #1c1c1c 100%)",
                                borderTopColor: "#444",
                                borderLeftColor: "#444",
                                borderBottomColor: "#444",
                                borderRightColor: "#444",
                                color: "transparent",
                                boxShadow: "none",
                                cursor: "default",
                              })}
                            >
                              &nbsp;
                            </Box>
                          </React.Fragment>
                        ))) : (() => {
                        // ── Single-Line Diagram: primary diagram ต่อกิ่ง AI Service
                        // groups ลงตรงๆ (main chain) ส่วน diagram อื่นในแผนกเดียวกัน
                        // แตกกิ่งออกด้านข้าง — คอลัมน์ครึ่งซ้ายของ menuGroups แตกไปทาง
                        // ซ้าย (ออกจากศูนย์กลาง) ครึ่งขวาแตกไปทางขวา กันไม่ให้กิ่งของ
                        // แผนกที่อยู่ติดกันชนกันตรงกลาง
                        const [primary, ...siblings] = diagrams;
                        const primaryRawName = primary.name.replace(/\.json$/i, "");
                        const primaryLabel = primaryRawName.replace(/_/g, " ");
                        const primaryGroups = diagramGroupsMap[primaryRawName] ?? [];
                        const branchLeft = idx < menuGroups.length / 2;
                        const activeSx = (active: boolean) =>
                          active ? { background: "#f0f0f0", color: "#000" } : {};

                        const siblingsColumn = siblings.length > 0 && (
                          <Box sx={{ display: "flex", flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start" }}>
                            {siblings.map((sib, i) => {
                              const sibRawName = sib.name.replace(/\.json$/i, "");
                              const sibLabel = sibRawName.replace(/_/g, " ");
                              const sibGroups = diagramGroupsMap[sibRawName] ?? [];
                              const sibActive = viewState === sibRawName && !isolatedNodeId;
                              return (
                                <React.Fragment key={sib.name}>
                                  {i > 0 && (
                                    <Box sx={{ width: 22, height: "2px", bgcolor: "#ff0000", flexShrink: 0, mt: 2.375 }} />
                                  )}
                                  <Box sx={{ display: "flex", flexDirection: "column", alignItems: "flex-start" }}>
                                    <Box
                                      component="button"
                                      type="button"
                                      onClick={() => navigateToDiagram(sibRawName)}
                                      sx={retroBoxSx({
                                        width: 210,
                                        minWidth: 210,
                                        cursor: "pointer",
                                        fontSize: "0.7rem",
                                        ...activeSx(sibActive),
                                        "&:hover": { background: "#d4d4d4" },
                                        "&:active": {
                                          borderTopColor: "#404040",
                                          borderLeftColor: "#404040",
                                          borderBottomColor: "#ffffff",
                                          borderRightColor: "#ffffff",
                                          boxShadow: "inset -1px -1px 0 #dfdfdf, inset 1px 1px 0 #808080",
                                        },
                                      })}
                                    >
                                      {sibLabel.toUpperCase()}
                                    </Box>
                                    {sibGroups.map(g => {
                                      const gActive = viewState === sibRawName && isolatedNodeId === g.id;
                                      return (
                                        <React.Fragment key={g.id}>
                                          <Box sx={{ width: 210, display: "flex", justifyContent: "center" }}>
                                            <Box sx={{ width: "2px", height: 14, bgcolor: "#ff0000" }} />
                                          </Box>
                                          <Box
                                            component="button"
                                            type="button"
                                            onClick={() => navigateToDiagram(sibRawName, g.id)}
                                            sx={retroBoxSx({
                                              width: 210,
                                              minWidth: 210,
                                              cursor: "pointer",
                                              fontSize: "0.65rem",
                                              ...activeSx(gActive),
                                              "&:hover": { background: "#d4d4d4" },
                                              "&:active": {
                                                borderTopColor: "#404040",
                                                borderLeftColor: "#404040",
                                                borderBottomColor: "#ffffff",
                                                borderRightColor: "#ffffff",
                                                boxShadow: "inset -1px -1px 0 #dfdfdf, inset 1px 1px 0 #808080",
                                              },
                                            })}
                                          >
                                            IPV4 {g.label}
                                          </Box>
                                        </React.Fragment>
                                      );
                                    })}
                                  </Box>
                                </React.Fragment>
                              );
                            })}
                          </Box>
                        );

                        const branchConnector = (
                          <Box sx={{ width: 22, height: "2px", bgcolor: "#ff0000", flexShrink: 0, mt: 2.375 }} />
                        );

                        // mockup กล่องเปล่าไม่มีชื่อ กดไม่ได้ — ใช้เมื่อยังไม่มี sibling
                        // diagram จริงในแผนกนี้ (รอข้อมูลจริงมาแทนที่ทีหลัง อัตโนมัติ)
                        const emptySiblingBoxSx = retroBoxSx({
                          width: 210,
                          minWidth: 210,
                          color: "transparent",
                          cursor: "default",
                        });
                        const placeholderSiblingsColumn = (
                          <Box sx={{ display: "flex", flexDirection: "row", flexWrap: "nowrap", alignItems: "flex-start" }}>
                            {Array.from({ length: 2 }).map((_, i) => (
                              <React.Fragment key={`sib-placeholder-${i}`}>
                                {i > 0 && (
                                  <Box sx={{ width: 22, height: "2px", bgcolor: "#ff0000", flexShrink: 0, mt: 2.375 }} />
                                )}
                                <Box sx={emptySiblingBoxSx}>
                                  &nbsp;
                                </Box>
                              </React.Fragment>
                            ))}
                          </Box>
                        );
                        const effectiveSiblingsColumn = siblings.length > 0 ? siblingsColumn : placeholderSiblingsColumn;

                        const primaryActive = viewState === primaryRawName && !isolatedNodeId;

                        return (
                          <>

                            {connector}
                            {/* position:relative + แตกกิ่งแบบ absolute เพื่อให้ปุ่ม primary
                                อยู่ตำแหน่ง x เดิมเสมอ (ตรงกับ dept header / ALL MIMIC DIAGRAM)
                                ไม่ว่ากิ่ง sibling จะไปทางไหน */}
                            <Box sx={{ position: "relative", width: 260 }}>
                              <Box
                                component="button"
                                type="button"
                                onClick={() => navigateToDiagram(primaryRawName)}
                                sx={retroBoxSx({
                                  cursor: "pointer",
                                  fontWeight: 600,
                                  ...activeSx(primaryActive),
                                  "&:hover": { background: "#d4d4d4" },
                                  "&:active": {
                                    borderTopColor: "#404040",
                                    borderLeftColor: "#404040",
                                    borderBottomColor: "#ffffff",
                                    borderRightColor: "#ffffff",
                                    boxShadow: "inset -1px -1px 0 #dfdfdf, inset 1px 1px 0 #808080",
                                  },
                                })}
                              >
                                {primaryLabel.toUpperCase()}
                              </Box>

                              {/* กิ่งข้าง — render เสมอ (จริงถ้ามี sibling, mockup ถ้ายังไม่มี) */}
                              <Box sx={{
                                position: "absolute",
                                top: 0,
                                ...(branchLeft ? { right: "100%" } : { left: "100%" }),
                                display: "flex",
                                alignItems: "flex-start",
                              }}>
                                {branchLeft && effectiveSiblingsColumn}
                                {branchConnector}
                                {!branchLeft && effectiveSiblingsColumn}
                              </Box>
                            </Box>

                            {/* Primary diagram's own AI Service groups — ต่อลงตรงๆ */}
                            {primaryGroups.map(g => {
                              const gActive = viewState === primaryRawName && isolatedNodeId === g.id;
                              return (
                                <React.Fragment key={g.id}>
                                  <Box sx={{ height: 4 }} />
                                  <Box
                                    component="button"
                                    type="button"
                                    onClick={() => navigateToDiagram(primaryRawName, g.id)}
                                    sx={retroBoxSx({
                                      cursor: "pointer",
                                      fontSize: "0.75rem",
                                      ...activeSx(gActive),
                                      "&:hover": { background: "#d4d4d4" },
                                      "&:active": {
                                        borderTopColor: "#404040",
                                        borderLeftColor: "#404040",
                                        borderBottomColor: "#ffffff",
                                        borderRightColor: "#ffffff",
                                        boxShadow: "inset -1px -1px 0 #dfdfdf, inset 1px 1px 0 #808080",
                                      },
                                    })}
                                  >
                                    IPV4 {g.label}
                                  </Box>
                                </React.Fragment>
                              );
                            })}
                          </>
                        );
                      })()}
                    </Box>
                  );

                  return column;
                })
              )}
            </Box>
          </Box>
        </Box>
        ) : (
        <>
        <Box
          onClick={handleStatusClick}
          sx={{
            position: "absolute", top: 20, right: 20, zIndex: 1000,
            textAlign: "right", cursor: "pointer",
            "&:hover": { opacity: 0.75 }, transition: "opacity 0.2s",
          }}
        >
          <Typography sx={{ color: "#00ff00", fontSize: "1.2rem", fontWeight: "bold",
            textShadow: "0px 0px 8px rgba(0,255,0,0.6)", lineHeight: 1.2 }}>
            {bangkokTime}
          </Typography>
          <Typography sx={{ color: "#00ff00", fontSize: "0.9rem", opacity: 0.75, letterSpacing: 1 }}>
            SYSTEM STATUS: OPERATIONAL
          </Typography>
{/*           <Typography sx={{ color: "#00ff00", fontSize: "0.9rem", opacity: 0.75, letterSpacing: 1 }}>
            {statusLabel}
          </Typography>
          {viewState !== null && viewState !== "all" && (
            <Typography sx={{ color: "#00ff00", fontSize: "0.72rem", opacity: 0.6, letterSpacing: 1.5, mt: 0.15 }}>
              SINGLE-LINE DIAGRAM
            </Typography>
          )}
          {viewState !== null && viewState !== "all" && (
            <Typography sx={{ color: "#888", fontSize: "0.72rem", mt: 0.3 }}>
              click → factory map
            </Typography>
          )} */}
        </Box>

        <Box
          sx={{
            position: "absolute",
            top: 20,
            left: 20,
            zIndex: 1000,
            display: "flex",
            alignItems: "center",
            gap: 3,
          }}
        >
          <Box
            onClick={() => setShowLandingMenu(true)}
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1,
              color: "rgba(255,255,255,0.6)",
              cursor: "pointer",
              transition: "0.2s",
              "&:hover": {
                color: "#fff",
              },
            }}
          >
            <MenuIcon sx={{ fontSize: 18 }} />
            <Typography sx={{ fontSize: "0.8rem" }}>
              MIMIC DIAGRAM
            </Typography>
          </Box>

          {isolatedNodeId && (
            <Box
              onClick={() => setIsolatedNodeId(null)}
              sx={{
                display: "flex",
                alignItems: "center",
                gap: 1,
                color: "rgba(255,255,255,0.6)",
                cursor: "pointer",
                transition: "0.2s",
                "&:hover": {
                  color: "#fff",
                },
              }}
            >
              <FullscreenExitIcon sx={{ fontSize: 18 }} />
              <Typography sx={{ fontSize: "0.8rem" }}>
                FULL DIAGRAM
              </Typography>
            </Box>
          )}
        </Box>

        <Box sx={{ width: "100%", height: "100%", position: "relative" }}>
          {viewState === null && (
            <FactoryMappingView onSelectProject={handleSelectProject} ipOnlineMap={ipOnlineMap} />
          )}
          {viewState !== null && (
            <ReactFlow
            key={viewState}
              onInit={(instance) => { rfInstanceRef.current = instance; }}
              // Isolation toggle is wired via data.onNodeClick (see displayNodes above)
              // instead of this prop — UniversalBaseNode's own onClick already fires
              // first for every node and doesn't stop propagation, so using both here
              // too would toggle isolatedNodeId twice per click (right back to its
              // starting value) instead of once.
              nodes={displayNodes}
              edges={displayEdges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.15 }}
              minZoom={0.01}
              maxZoom={1.5}
              colorMode={mode}
              defaultEdgeOptions={{
                type: "step", animated: false,
                style: { stroke: "#fbc02d", strokeWidth: 2 },
              }}
              nodesDraggable={false}
              nodesConnectable={false}
              elementsSelectable={true}
              panOnDrag={true}
              zoomOnScroll={true}
              nodesFocusable={false}
              // ข้ามการ render node/edge ที่อยู่นอก viewport ปัจจุบันไปเลย (virtualization) —
              // "all view" รวมหลาย diagram เป็น canvas เดียวได้เป็นร้อยๆ node ส่วนใหญ่ไม่ได้
              // อยู่ในจอพร้อมกัน ช่วยลดงาน repaint ตอนลาก/pan ได้มาก โดยเฉพาะกับ effect ใน
              // icon SVG ของแต่ละ node ที่แพงกว่า div เปล่าๆ
              onlyRenderVisibleElements={true}
              proOptions={{ hideAttribution: true }}
            />
          )}
        </Box>

        <IconButton
          onClick={toggleFullscreen}
          sx={{ position: "absolute", bottom: 10, right: 10, zIndex: 1000,
            color: "rgba(255,255,255,0.3)", "&:hover": { color: "#fff" } }}
        >
          {!isFullscreen && <FullscreenIcon />}
        </IconButton>
        </>
        )}
      </Box>
    </ThemeProvider>
    </ProtectedRoute>
  );
};

export default AiVisionScada;

// ── ScadaViewReactFlow ─────────────────────────────────────────────────────────
interface ScadaViewProps { nodes: Node[]; edges: Edge[]; }

export const ScadaViewReactFlow: React.FC<ScadaViewProps> = ({ nodes, edges }) => {
  const theme = useTheme();
  return (
    <ReactFlow
      nodes={nodes} edges={edges} nodeTypes={nodeTypes}
      fitView fitViewOptions={{ padding: 0.2 }}
      minZoom={0.01} maxZoom={1.5} colorMode={theme.palette.mode}
      defaultEdgeOptions={{
        type: "step", animated: false,
        style: { stroke: "#fbc02d", strokeWidth: 2 },
      }}
      nodesDraggable={false} nodesConnectable={false}
      elementsSelectable={true} panOnDrag={true}
      zoomOnScroll={true} nodesFocusable={false}
      proOptions={{ hideAttribution: true }}
    />
  );
};
