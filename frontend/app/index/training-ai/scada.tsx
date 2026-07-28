"use client";

import React, { useState, useCallback, useRef, useEffect } from "react";
import { ThemeProvider, createTheme } from "@mui/material/styles";
import {
  ReactFlow, addEdge, Background, applyEdgeChanges, applyNodeChanges,
  Node, Edge, OnNodesChange, OnEdgesChange, Panel, Connection, MarkerType
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  Box, Button, Typography, Paper, Stack, Divider, TextField, IconButton,
  Dialog, DialogTitle, useTheme, DialogContent, DialogActions, Grid, Menu,
  MenuItem, Tooltip, CircularProgress, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TablePagination, InputAdornment, Chip,
  Checkbox, FormControlLabel, FormGroup, Select, InputLabel, FormControl,
  ListItemIcon, ListItemText, Tabs, Tab
} from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import HorizontalRuleIcon from "@mui/icons-material/HorizontalRule";
import LinkedCameraIcon from "@mui/icons-material/LinkedCamera";
import CloudIcon from "@mui/icons-material/Cloud";
import {
  Save, Storage, Memory, SettingsSystemDaydream, BugReport,
  ChevronRight, ChevronLeft, Delete, Settings, TextFields, CropFree,
  Layers, FileUpload, PlayArrow, DeleteSweep, Search, Add,
  ArrowBack, FolderOpen, InsertDriveFile, Draw, Stop, Visibility, VisibilityOff,
  Folder as FolderIcon,
} from "@mui/icons-material";
import PrecisionManufacturingIcon from "@mui/icons-material/PrecisionManufacturing";
import ArrowRightAltIcon from "@mui/icons-material/ArrowRightAlt";
import RemoveIcon from "@mui/icons-material/Remove";
import SyncAltIcon from "@mui/icons-material/SyncAlt";
import ToggleButton from "@mui/material/ToggleButton";
import ToggleButtonGroup from "@mui/material/ToggleButtonGroup";
import { handleConfirmConfig, cameraManagement, getAuthHeaders, getEmployee } from "../../callback/index";
import LocalOfferIcon from "@mui/icons-material/LocalOffer";
import {
  UniversalTagNode, UniversalLineNode, UniversalGroupNode, UniversalTextNode,
  UniversalZoneNode, UniversalRackServerNode, UniversalBaseNode, TenServerRackIcon, MqttBrokerNode,
  UniversalValveNode
} from "../node/page";
import { showSnackbar } from "@/components/snackbar";
import { aiFetch } from "@/lib/aiAuth";
import AlignHorizontalCenterIcon from '@mui/icons-material/AlignHorizontalCenter';
import Loader from "@/components/loader";
import { ImagesGalleryPage } from "./Imagesgallerypage";
import ModelStorePage from "../store-model/page";
import ImageIcon from '@mui/icons-material/Image';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMoveOutlined';
import { ValveIcon } from "../node/valve";
import { useAlertDialog } from "@/components/AlertDialog";
import { CodeEditor } from "@/components/CodeEditor";
import { nodeTypes, nodeItems } from "./scadaEditNodeTypes";
import { useGatewayFileEditor } from "./hooks/useGatewayFileEditor";
import { EdgeStyleToolbar } from "./EdgeStyleToolbar";
import { LineStyleToolbar } from "./LineStyleToolbar";
import { EditorToolbar } from "./EditorToolbar";
import { ApplyDialog } from "./ApplyDialog";
import { DiagramListView } from "./DiagramListView";
import { ShapeConfigPanel } from "./configPanels/ShapeConfigPanel";
import {
  TextNodeConfigPanel, ZoneGroupConfigPanel, WebServerConfigPanel, TagConfigPanel,
  PrecisionMfgConfigPanel, LineConfigPanel, RackServerConfigPanel,
} from "./configPanels/SimpleConfigPanels";
import { DatabaseConfigPanel } from "./configPanels/DatabaseConfigPanel";
import { MqttBrokerConfigPanel } from "./configPanels/MqttBrokerConfigPanel";

const RefreshingImage: React.FC<{ url: string }> = ({ url }) => {
  const [src, setSrc] = useState("");
  // /api/rtsp-proxy runs ffmpeg ON THIS Next.js SERVER, reaching the camera's
  // RTSP URL directly — cameras on an isolated factory network the server
  // itself has no route to will 504 on every single poll here forever,
  // silently (empty src = black box, no error shown at all). Track
  // consecutive failures so that case surfaces an actual message instead of
  // an indistinguishable black screen — the real fix is filling in this
  // camera's "Jetson IP" so it relays through a device that CAN reach the
  // camera instead of using this direct fallback.
  const [failCount, setFailCount] = useState(0);
  const isFetchingRef = useRef(false);

  useEffect(() => {
    setFailCount(0);
    // fetch แรก ทันที
    const fetchFrame = async () => {
      if (isFetchingRef.current) return; // skip ถ้ายังรอผลอยู่
      isFetchingRef.current = true;
      try {
        const res = await fetch(
          `/api/rtsp-proxy?url=${encodeURIComponent(url)}&t=${Date.now()}`,
          { cache: "no-store" }
        );
        if (res.ok) {
          const blob = await res.blob();
          const objectUrl = URL.createObjectURL(blob);
          setSrc((prev) => {
            if (prev) URL.revokeObjectURL(prev); // cleanup old blob
            return objectUrl;
          });
          setFailCount(0);
        } else {
          setFailCount((n) => n + 1);
        }
      } catch {
        setFailCount((n) => n + 1);
      } finally {
        isFetchingRef.current = false;
      }
    };

    fetchFrame();
    const interval = setInterval(fetchFrame, 1200); // เว้น 1.2s ให้ ffmpeg มีเวลา
    return () => clearInterval(interval);
  }, [url]);

  if (!src && failCount >= 3) {
    return (
      <Box sx={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", p: 3, textAlign: "center" }}>
        <Typography sx={{ fontSize: 13, color: "#f44336" }}>
          Can't reach this camera directly from the server (timing out repeatedly).
          If this camera is on a factory-floor network, set this camera's
          "Jetson IP" field to relay through a device that can reach it,
          instead of using the direct connection.
        </Typography>
      </Box>
    );
  }

  return (
    <img
      src={src}
      style={{ width: "100%", height: "100%", objectFit: "fill" }}
    />
  );
};

// ==================== Types ====================
interface ZoneData {
  name: string;
  x_min: number;
  y_min: number;
  x_max: number;
  y_max: number;
}

interface ZonePolygon {
  name: string;
  points: { x: number; y: number }[];
  color?: string;
}

// Cycled by zone index so each zone on a camera gets a visually distinct
// color, in both the frontend canvas preview and the backend video overlay
// (see ZONE_COLOR_PALETTE in ai_pipeline.py — keep these two lists in sync).
const ZONE_COLOR_PALETTE = [
  "#f44336", "#2196f3", "#4caf50", "#ff9800",
  "#9c27b0", "#00bcd4", "#ffeb3b", "#e91e63",
];

// ==================== Helper ====================
function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface ScadaAiMappingProps {
  onViewChange?: (isEditor: boolean) => void;
  // When set (from the new AI-Initiative project detail page), the diagram
  // list is filtered to only diagrams "linked" to this project — see
  // getLinkedDiagramNames/linkDiagramToProject below. Undefined (the
  // standalone /index/scada-ai page, which passes nothing here) keeps the
  // existing unfiltered behavior byte-for-byte.
  projectKey?: string;
}

// KNOWN GAP workaround: the underlying diagram storage (PMIS_SMART_DIAGRAM)
// has no real concept of the new AI Service API's project_key — diagrams are
// still just a shared, department-scoped, flat list. Rather than mutating the
// stored filename scheme (which would touch every place a diagram's name is
// displayed, including the unrelated standalone /index/scada-ai page), this
// keeps a lightweight local link registry: "which diagram filenames were
// saved from within which project's tab." Per-browser only, not synced
// across devices/users — an acceptable stopgap for a feature explicitly
// flagged as deferred, not a real backend-level fix.
const DIAGRAM_LINKS_KEY = "aiInitiativeDiagramLinks";

function getLinkedDiagramNames(projectKey: string): string[] {
  try {
    const raw = localStorage.getItem(DIAGRAM_LINKS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    return map[projectKey] || [];
  } catch {
    return [];
  }
}

function linkDiagramToProject(projectKey: string, filename: string) {
  try {
    const raw = localStorage.getItem(DIAGRAM_LINKS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string[]>) : {};
    const existing = map[projectKey] || [];
    if (!existing.includes(filename)) {
      map[projectKey] = [...existing, filename];
      localStorage.setItem(DIAGRAM_LINKS_KEY, JSON.stringify(map));
    }
  } catch {
    // best-effort — localStorage may be unavailable (private mode, quota)
  }
}

// This editor's canvas/toolbars/list view are hardcoded dark regardless of
// the app's light/dark theme setting, but MUI Dialog/Menu/Select/etc. here
// normally follow the ambient ThemeProvider from app/providers.tsx — so on
// the app's light theme they rendered as light popups floating over an
// all-dark editor. Forcing dark just for this component's own output (not
// the whole /index/training-ai route — the other tabs there should keep
// following the app theme normally) keeps every Dialog/Menu here consistent
// no matter what the global theme toggle is set to. Defined at module scope
// so it's a stable reference across renders.
const scadaDarkTheme = createTheme({
  palette: {
    mode: "dark",
    // Matches the primary/secondary colors app/providers.tsx's root theme
    // sets — only palette.mode differs here, so buttons/links inside these
    // dialogs stay the same brand colors instead of falling back to MUI's
    // default dark-mode blue.
    primary: { main: "#1976d2" },
    secondary: { main: "#dc004e" },
  },
});
const withDarkTheme = (node: React.ReactNode) => (
  <ThemeProvider theme={scadaDarkTheme}>{node}</ThemeProvider>
);

// ==================== Main Component ====================
const ScadaAiMapping: React.FC<ScadaAiMappingProps> = ({ onViewChange, projectKey }) => {
  const [linkedDiagramNames, setLinkedDiagramNames] = useState<string[]>(() =>
    projectKey ? getLinkedDiagramNames(projectKey) : []
  );

  // ── "New Diagram" project picker ────────────────────────────────────────
  // Only relevant when this component is mounted WITHOUT a fixed projectKey
  // (the standalone sidebar "AI Mimic Diagram" page — see training-ai/page.tsx's
  // tab=mimic panel). There, a brand-new diagram has no project to link to
  // by default, so "New Diagram" asks first instead of silently creating an
  // unlinked one. When projectKey IS provided (the old per-project-tab
  // usage, if ever reused again), this whole flow is skipped — handleNewDiagram
  // goes straight to the editor exactly like before.
  const [newDiagramPickerOpen, setNewDiagramPickerOpen] = useState(false);
  const [pickerProjects, setPickerProjects] = useState<{ project_key: string; name: string; description?: string }[]>([]);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerSelectedKey, setPickerSelectedKey] = useState("");
  const [linkedProjectKeyForNewDiagram, setLinkedProjectKeyForNewDiagram] = useState<string | null>(null);

  useEffect(() => {
    if (!newDiagramPickerOpen) return;
    setPickerLoading(true);
    aiFetch("/projects?limit=100&offset=0")
      .then((res) => res.json())
      .then((body) => setPickerProjects(Array.isArray(body?.data) ? body.data : []))
      .catch(() => setPickerProjects([]))
      .finally(() => setPickerLoading(false));
  }, [newDiagramPickerOpen]);

  const confirmNewDiagramProject = useCallback(() => {
    if (!pickerSelectedKey) return;
    setLinkedProjectKeyForNewDiagram(pickerSelectedKey);
    setNewDiagramPickerOpen(false);
    setNodes([]);
    setEdges([]);
    setCurrentFilename(null);
    setProjectName("");
    setView("editor");
    onViewChange?.(true);
  }, [pickerSelectedKey, onViewChange]);

  const theme = useTheme();
  // NOT theme.palette.mode — useTheme() here reads the AMBIENT/app-wide
  // theme (whatever the user's light/dark toggle is set to), because this
  // hook runs before this component's own return wraps its JSX in the
  // always-dark scadaDarkTheme (see withDarkTheme below). Every isDark usage
  // in this file only ever renders inside that forced-dark canvas/dialog UI,
  // so deriving it from the ambient theme would silently flip to the light
  // branch whenever the app theme happens to be light — e.g. textFieldStyle's
  // border color picking rgba(0,0,0,0.23) (near-black, invisible) against
  // the dialog's dark background instead of the light-on-dark color it needs.
  const isDark = true;
  const BACKEND_URL = "http://192.168.97.79:8001";
  const { showConfirm, showAlert, dialog: mainAlertDialogEl } = useAlertDialog();
  const [dbConfigStatus, setDbConfigStatus] = useState<{ loading: boolean; testing: boolean; saving: boolean; loadError: string | null }>({
    loading: false, testing: false, saving: false, loadError: null,
  });
  // Set when the diagram already has a saved DB config for this project AND
  // the connected device reports a DIFFERENT one — the diagram-saved value
  // is treated as canonical (this project's one source of truth for which
  // DB it uses), so a mismatch is surfaced instead of silently overwritten.
  const [dbConfigMismatch, setDbConfigMismatch] = useState<string | null>(null);

  // Read-only DB identity shown inside the serviceAi dialog (How It Works /
  // Detection Logic tabs) — SEPARATE from the editable "database" node dialog
  // above (tempData.dbServer/etc.), which only loads when a "database" node
  // itself is open. This is just "what DB does ctx.db.insert()/ctx.recording.tag()
  // actually write to", fetched straight from this device's own IP.
  const [connectedDbInfo, setConnectedDbInfo] = useState<{ SERVER: string; DATABASE: string; UID: string } | null>(null);
  const [connectedDbInfoError, setConnectedDbInfoError] = useState<string | null>(null);

  // ── Detection Settings (serviceAi node) ─────────────────────────────────
  // Plain numeric config, not code — the zone-duration/motion-tuning
  // constants the built-in pipeline already uses (LIMIT_SEC etc.), now
  // editable instead of hardcoded. No sandbox involved at all.
  type DetectionConfig = {
    LIMIT_SEC: number; TRACK_TIMEOUT_SEC: number; RECOVER_THRESHOLD_SEC: number;
    MAX_TRACK_AGE_SEC: number; OUTSIDE_DEBOUNCE: number; RECORD_COOLDOWN_SEC: number;
    MOVE_THRESHOLD: number; RECORD_ON_ENTRY: boolean;
  };
  // Same defaults the device itself falls back to (config/settings.py's
  // _DETECTION_DEFAULTS in both GatewayNode trees) — shown for a node with
  // no IP set yet, or one whose device isn't reachable, so a fresh/
  // unconnected node's tab looks and behaves like a real one instead of
  // sitting blank behind an error.
  const DETECTION_CONFIG_DEFAULT: DetectionConfig = {
    LIMIT_SEC: 2, TRACK_TIMEOUT_SEC: 3, RECOVER_THRESHOLD_SEC: 3,
    MAX_TRACK_AGE_SEC: 60, OUTSIDE_DEBOUNCE: 1.5, RECORD_COOLDOWN_SEC: 3,
    MOVE_THRESHOLD: 10, RECORD_ON_ENTRY: true,
  };
  const [detectionConfig, setDetectionConfig] = useState<DetectionConfig | null>(null);
  const [detectionConfigStatus, setDetectionConfigStatus] = useState<{ loading: boolean; saving: boolean; loadError: string | null }>({
    loading: false, saving: false, loadError: null,
  });

  // ── Detection Logic editor (serviceAi node) ─────────────────────────────
  // ONE script, THREE optional functions — should_record()/decide()/handle()
  // — edited, saved, and tested together as a single file even though they
  // fire at three different real moments in the pipeline:
  //   should_record()  fires EARLY, the moment an object is first seen for a
  //                     camera that isn't already recording.
  //   decide()          fires once a track's zone dwell is complete.
  //   handle()          fires AFTER the verdict above is final, video is
  //                     already recorded, and Non_Stop_Detection is already
  //                     written.
  // should_record/decide run SYNCHRONOUSLY on the device's single shared MQTT
  // thread, I/O-free, bounded to a 150ms timeout (device-side, not
  // configurable here) — they can only ever return a verdict/boolean, never
  // touch video files or the DB directly. handle() runs after, in its own
  // background thread, with the full ctx.db/ctx.http/ctx.recording toolkit —
  // ctx.recording.stop()/.extend()/.tag() control the recording already in
  // progress via the same safe, lock-guarded mechanisms the built-in pipeline
  // itself uses (no raw subprocess/file access, ever).
  const [detectionLogicCode, setDetectionLogicCode] = useState("");
  const [detectionLogicStatus, setDetectionLogicStatus] = useState<{ loading: boolean; saving: boolean; testing: boolean; loadError: string | null }>({
    loading: false, saving: false, testing: false, loadError: null,
  });
  const [detectionLogicTestResult, setDetectionLogicTestResult] = useState<{
    recording_gate: { should_start: boolean | null; overridden: boolean; logs: string[]; error: string | null } | null;
    decision: { decision: string | null; overridden: boolean; logs: string[]; error: string | null } | null;
    after_detection: { ok: boolean; logs: string[]; error: string | null } | null;
    error: string | null;
    sent: { recording_gate_context: any; decision_context: any; payload: any } | null;
  } | null>(null);

  const [serviceAiTab, setServiceAiTab] = useState<"general" | "detectionSettings" | "detectionLogic" | "library">("general");

  // ── Models tab: list of models uploaded to this serviceAi's device (GET /model/list) ──
  interface DeviceModelEntry {
    id: string;
    filename: string;
    label?: string;
    uploaded_at?: string;
    status: "converting" | "ready" | "error";
    engine_filename?: string | null;
    error?: string | null;
  }
  const [deviceModels, setDeviceModels] = useState<DeviceModelEntry[]>([]);
  const [deviceModelsLoading, setDeviceModelsLoading] = useState(false);
  const [deviceModelsError, setDeviceModelsError] = useState<string | null>(null);
  const [modelUploading, setModelUploading] = useState(false);
  // Picking a file stages it here — it does NOT hit the network yet. The
  // actual upload only fires when the dialog's own SAVE button is clicked
  // (see saveConfig), same "pick now, commit on Save" pattern the rest of
  // this dialog already uses (tempData isn't written to the node until
  // Save either) — uploading the instant a file is picked surprised users
  // who expected to be able to change their mind first.
  const [pendingModelFiles, setPendingModelFiles] = useState<File[]>([]);

  const fetchDeviceModels = useCallback(async (ip: string) => {
    if (!ip) return;
    setDeviceModelsLoading(true);
    setDeviceModelsError(null);
    try {
      const res = await fetch(`http://${ip}:8000/model/list`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setDeviceModels(Array.isArray(data?.models) ? data.models : []);
    } catch (e: any) {
      setDeviceModelsError(e?.message || "Failed to reach device");
      setDeviceModels([]);
    } finally {
      setDeviceModelsLoading(false);
    }
  }, []);

  const deleteDeviceModel = async (ip: string, modelId: string) => {
    try {
      const res = await fetch(`http://${ip}:8000/model/delete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: modelId }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showSnackbar("Model deleted", "success");
      fetchDeviceModels(ip);
    } catch (e: any) {
      showSnackbar(`Delete failed: ${e?.message || e}`, "error");
    }
  };

  // Immediate upload, straight from the Models tab — separate from the
  // General tab's YOLO Model File field (which stages one file, only sent
  // on the whole Apply flow). That single field made adding a SECOND model
  // easy to miss/confusing ("only one field"); this uploads on selection
  // and refreshes the list right away, so adding model after model is just
  // click-pick-repeat, no Apply detour needed.
  const uploadDeviceModel = async (ip: string, file: File) => {
    setModelUploading(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120000);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch(`http://${ip}:8000/model/upload`, {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });
      if (!res.ok) {
        const detail = await res.text().catch(() => "");
        throw new Error(`HTTP ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ""}`);
      }
      const data = await res.json().catch(() => ({}));
      showSnackbar(
        data?.converting ? `${file.name} uploaded — converting on device…` : `${file.name} uploaded`,
        "success"
      );
      fetchDeviceModels(ip);
    } catch (e: any) {
      const msg = e?.name === "AbortError" ? "Timeout (120s)" : e?.message ?? String(e);
      showSnackbar(`Upload failed: ${msg}`, "error");
    } finally {
      clearTimeout(timer);
      setModelUploading(false);
    }
  };

  // Actual starting value for a serviceAi node that has never had detection
  // logic saved yet (fresh node, or a device that was never configured) —
  // shown directly, no button/click needed. Every function here is REAL,
  // ACTIVE code — should_record()/decide()/handle() are the three hooks the
  // runtime actually calls, and insert_detection_to_db() really executes and
  // really writes to the DB shown above, via ctx.db.insert() (parameterized,
  // identifier-checked — never raw SQL/connection, by design of this
  // sandbox). It's a genuinely safe, working example to build from, not a
  // dead reference.
  const DETECTION_LOGIC_DEFAULT = `CONFIG_TIME = 2


def should_record(context, default_should_start, ctx):
    # True/False: start recording now?
    if not context["zone"] or context["zone"].strip().lower() == "outside zone":
        return False
    return True


def decide(context, default_status, ctx):
    # Stayed in the zone >= CONFIG_TIME seconds -> OK, otherwise NG
    if context["duration_sec"] >= CONFIG_TIME:
        return "OK"
    return "NG"


def insert_detection_to_db(payload, ctx, table="My_Detection_Log"):
    # Write your own row — same DB shown above (ctx.db writes to it), just
    # your own table so it never collides with the automatic
    # Non_Stop_Detection write. Create the table yourself first.
    ctx.db.insert(table, {
        "TRACK_ID":     payload["track_id"],
        "CAMERA_NAME":  payload["camera"],
        "OBJ_NAME":     payload["object"],
        "STATUS":       payload["status"],
        "ZONE":         payload["zone"],
        "VIDEO_NAME":   payload["video_name"],
        "IP_ADDRESS":   payload["ip_address"],
        "DURATION_SEC": payload["duration_sec"],
    })


def handle(payload, ctx):
    # OK and NG are already written to Non_Stop_Detection automatically by
    # the built-in pipeline before this ever runs — this is your OWN extra
    # insert, real and working:
    insert_detection_to_db(payload, ctx)
`;

  // ── Detection Logic RAW FILE editor (serviceAi node) ────────────────────
  // Real, unrestricted per-project backend file — detection/projects/<slug>/
  // detection_logic.py under whichever folder is picked as Source Code
  // (Process_Jetson / Jetson_Base). No sandbox: same trust model as editing
  // the pipeline itself. Reuses the valve node's gw* file read/write/save
  // plumbing below (loadGwFolders/loadGwFile/saveGwFile) — only one node
  // dialog is ever open at a time, so there's no state collision.
  // Starter content shown (not written to disk) when a project doesn't have
  // its own file yet — nothing is created until the user hits Save.
  const PROJECT_LOGIC_TEMPLATE = `import uuid
from datetime import datetime
from database.db_manager import get_db_connection

def decide_status(payload: dict, default_status: str) -> str:
    print(payload)
`;

  // Same slug charset as the backend's _project_slug() in
  // mqtt/user_handler_runtime.py / detection/project_code_loader.py — keep
  // these three in sync if the algorithm ever changes.
  const projectSlug = (name: string) => {
    const slug = name.trim().replace(/[^A-Za-z0-9ก-๙_-]+/g, "_").replace(/^_+|_+$/g, "");
    return slug || "project";
  };
  // Same charset as the backend's _ip_slug() in detection/project_code_loader.py.
  const ipSlug = (ip: string) => {
    const slug = ip.trim().replace(/[^A-Za-z0-9.-]+/g, "_").replace(/^_+|_+$/g, "");
    return slug || "device";
  };

  // gateway state — pure file I/O primitives live in useGatewayFileEditor()
  const {
    gwFolders, setGwFolders,
    gwLoading,
    gwSelFolder, setGwSelFolder,
    gwSelFile, setGwSelFile,
    gwContent, setGwContent,
    gwFilename, setGwFilename,
    gwDirty, setGwDirty,
    gwFileLoading, setGwFileLoading,
    gwSaving, setGwSaving,
    gwLoadOk, setGwLoadOk,
    gwEditorRef, gwLineNumRef,
    syncGwScroll,
    loadGwFolders,
    loadGwFile,
  } = useGatewayFileEditor(BACKEND_URL);
  const [view,                 setView]                 = useState<"list" | "editor" | "images" | "models">("list");
  const [imagesProjectFilename, setImagesProjectFilename] = useState<string>("");
  const [modelsProjectFilename, setModelsProjectFilename] = useState<string>("");

  // ── Department assignment for new diagrams ────────────────────────────
  // Superadmin can create a diagram under ANY department (not just their
  // own) — regular users always create under their own department (the
  // server enforces this too, see /api/scada-files POST).
  const [userData, setUserData] = useState<any>(null);
  const isSuperadmin = userData?.is_system_admin === true;
  const [availableProcesses, setAvailableProcesses] = useState<string[]>([]);
  const [newDiagramProcess, setNewDiagramProcess] = useState("");

  useEffect(() => {
    try {
      // New AI Service API's User object — a single object (not an array),
      // written by saveSession() in lib/aiAuth.ts at login.
      const raw = localStorage.getItem("userData");
      if (raw) {
        const parsed = JSON.parse(raw);
        setUserData(parsed);
        // KNOWN GAP: the new User schema has no department/process field —
        // a regular (non-superadmin) user's default diagram process can't
        // be pre-filled from their own profile anymore until the API
        // exposes an equivalent. Superadmins still pick from
        // availableProcesses below (unaffected — sourced from the
        // still-unmigrated /api/employee list, not from userData).
        setNewDiagramProcess("");
      }
    } catch (e) {
      console.log(e);
    }
  }, []);

  useEffect(() => {
    if (!isSuperadmin) return;
    getEmployee({ action: "getEmployee" })
      .then((rows: any[]) => {
        // Dedupe case-insensitively — EMP_PROCESS has known casing
        // inconsistencies (e.g. "safety" vs "Safety" for the same
        // department, confirmed on this exact table). Pick whichever
        // casing is most common among employees as the canonical form.
        const variantCounts = new Map<string, Map<string, number>>();
        for (const r of rows || []) {
          const raw = String(r?.EMP_PROCESS || "").trim();
          if (!raw) continue;
          const key = raw.toLowerCase();
          const variants = variantCounts.get(key) || new Map<string, number>();
          variants.set(raw, (variants.get(raw) || 0) + 1);
          variantCounts.set(key, variants);
        }
        const procs = Array.from(variantCounts.values())
          .map((variants) => {
            let best = "";
            let bestCount = -1;
            for (const [variant, count] of variants) {
              if (count > bestCount) {
                best = variant;
                bestCount = count;
              }
            }
            return best;
          })
          .sort();
        setAvailableProcesses(procs);
      })
      .catch(() => {});
  }, [isSuperadmin]);
  const [currentFilename, setCurrentFilename] = useState<string | null>(null);
  const [showRoiJson, setShowRoiJson] = useState(false);
  const [showZonesJson, setShowZonesJson] = useState(true);
  const [isStreaming, setIsStreaming] = useState(false);
  const [liveStreamUrl, setLiveStreamUrl] = useState<string | null>(null);
  const reactFlowWrapper = useRef<HTMLDivElement>(null);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [copiedNodes, setCopiedNodes] = useState<Node[]>([]);
  const [menuAnchor, setMenuAnchor] = useState<{ x: number; y: number; node: Node } | null>(null);
  const [configNode, setConfigNode] = useState<Node | null>(null);
  const [tempData, setTempData] = useState<any>({
    ...(configNode?.data || {}),
    zones: configNode?.data?.zones || [],
    zonePolygons: configNode?.data?.zonePolygons || []
  });

  const [reactFlowInstance, setReactFlowInstance] = useState<any>(null);
  const [projectDialogOpen, setProjectDialogOpen] = useState(false);
  const [projectName, setProjectName] = useState("");
  const [isConnected, setIsConnected] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [drawMode, setDrawMode] = useState<"ROI" | "Zone">("ROI");
  const [currentZoneName, setCurrentZoneName] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [streamImageUrl, setStreamImageUrl] = useState<string | null>(null);
  const [isRunMode, setIsRunMode] = useState(false);
  const healthSseRef = useRef<EventSource | null>(null);
  

// save — stays here (not in the hook) because it syncs gwContent back into
// the ReactFlow node's own data, which only the orchestrator has access to.
const saveGwFile = useCallback(async () => {
  // No !gwDirty guard here on purpose — clicking Save must always write
  // (and always confirm via snackbar) even when gwContent was only ever
  // auto-loaded/inherited and never hand-edited. A silent no-op here is
  // exactly what made it look like Save "did nothing" when saving an
  // untouched, auto-filled starting point.
  if (!gwSelFile) return;
  setGwSaving(true);
  try {
    const res = await fetch(`${BACKEND_URL}/api/gateway/file/write`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rel_path: gwSelFile, content: gwContent }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    setGwDirty(false);
    showSnackbar(`Saved: ${gwFilename}`, "success");

    // ── เพิ่ม: sync gwContent กลับเข้า node ทันที ──
    if (configNode) {
      setNodes((nds) =>
        nds.map((node) =>
          node.id === configNode.id
            ? {
                ...node,
                data: {
                  ...node.data,
                  gwContent,
                  gwSelFile,
                  gwSelFolder,
                  gwFilename,
                },
              }
            : node
        )
      );
    }
  } catch (e) {
    showSnackbar(`Save failed: ${e}`, "error");
  }
  setGwSaving(false);
}, [gwSelFile, gwContent, gwDirty, gwFilename, gwSelFolder, configNode]);
 
// Ctrl+S inside valve dialog
useEffect(() => {
  const handler = (e: KeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "s" && gwDirty && gwSelFile) {
      e.preventDefault();
      saveGwFile();
    }
  };
  window.addEventListener("keydown", handler);
  return () => window.removeEventListener("keydown", handler);
}, [gwDirty, gwSelFile, saveGwFile]);

useEffect(() => {
  const isValve =
    configNode?.type === "valve-twoway" || configNode?.type === "valve-gate";

  if (isValve) {
    // restore ค่าจาก node ก่อน
    const savedFolder  = configNode.data?.gwSelFolder  ? String(configNode.data.gwSelFolder)  : "";
    const savedFile    = configNode.data?.gwSelFile    ? String(configNode.data.gwSelFile)    : "";
    const savedContent = configNode.data?.gwContent    ? String(configNode.data.gwContent)    : "";
    const savedFilename= configNode.data?.gwFilename   ? String(configNode.data.gwFilename)   : "";

    setGwSelFolder(savedFolder);
    setGwSelFile(savedFile);
    setGwContent(savedContent);
    setGwFilename(savedFilename);
    setGwDirty(false);
  }

  // โหลด folders สำหรับทั้ง valve (code editor) และ serviceAi (source selection)
  if (isValve || configNode?.type === "serviceAi") {
    loadGwFolders();
  }
}, [configNode?.id]);

const handleOpenFile = useCallback(async (filename: string) => {
  try {
    const projectName = filename.replace(".json", "");
    const res = await fetch(`/api/scada-load?name=${encodeURIComponent(projectName)}`, { headers: getAuthHeaders() });
    if (!res.ok) throw new Error("Failed to load");
    const data = await res.json();
    setNodes(data.nodes || []);
    setEdges(data.edges || []);
    setCurrentFilename(filename);
    setView("editor");
    onViewChange?.(true);
  } catch (err) {
    showSnackbar("ไม่สามารถโหลดไฟล์ได้", "error");
  }
}, [onViewChange]);

  const handleNewDiagram = useCallback(() => {
    if (!projectKey) {
      // Standalone usage (no fixed projectKey) — ask which project this new
      // diagram belongs to before opening the editor (see the picker state above).
      setPickerSelectedKey("");
      setNewDiagramPickerOpen(true);
      return;
    }
    setNodes([]);
    setEdges([]);
    setCurrentFilename(null);
    setProjectName("");
    setView("editor");
    onViewChange?.(true);
  }, [onViewChange, projectKey]);

  const handleBackToList = useCallback(() => {
    setView("list");
    setCurrentFilename(null);
    setNodes([]);
    setEdges([]);
    setLinkedProjectKeyForNewDiagram(null);
    onViewChange?.(false);
  }, [onViewChange]);
  const handleBackFromImages = useCallback(() => {
    setView("list");
    setImagesProjectFilename("");
    onViewChange?.(false);
  }, [onViewChange]);
  const handleBackFromModels = useCallback(() => {
    setView("list");
    setModelsProjectFilename("");
    onViewChange?.(false);
  }, [onViewChange]);

  // ── Delete file ──
  const handleDeleteFile = useCallback(async (filename: string) => {
    await fetch(`/api/scada-files?filename=${encodeURIComponent(filename)}`, {
      method: "DELETE",
      headers: getAuthHeaders(),
    });
  }, []);

  const saveToFile = useCallback(async (filename: string) => {
    const res = await fetch("/api/scada-files", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...getAuthHeaders() },
      body: JSON.stringify({ filename, nodes, edges }),
    });
    if (!res.ok) throw new Error("Save failed");
    return res.json();
  }, [nodes, edges]);

  useEffect(() => {
    if (view !== "editor") return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
      if ((event.ctrlKey || event.metaKey) && event.key === "c") {
        event.preventDefault();
        const selectedNodes = nodes.filter((node) => node.selected);
        if (selectedNodes.length > 0) setCopiedNodes(selectedNodes);
      }
      if ((event.ctrlKey || event.metaKey) && event.key === "v") {
        event.preventDefault();
        if (copiedNodes.length > 0) {
          const newNodes = copiedNodes.map((node) => ({
            ...node,
            id: `${node.type}-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
            position: { x: node.position.x + 50, y: node.position.y + 50 },
            selected: true,
          }));
          setNodes((nds) => nds.map((n) => ({ ...n, selected: false })).concat(newNodes));
        }
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        const selectedNodeIds = nodes.filter((node) => node.selected).map((n) => n.id);
        if (selectedNodeIds.length > 0) {
          setNodes((nds) => nds.filter((n) => !selectedNodeIds.includes(n.id)));
          setEdges((eds) => eds.filter((e) => !selectedNodeIds.includes(e.source) && !selectedNodeIds.includes(e.target)));
        }
        setEdges((eds) => eds.filter((e) => !e.selected))
      }
      if (event.key === "e" || event.key === "E") {
        event.preventDefault();
        const selected = nodes.find((node) => node.selected);
        if (selected) {
          setConfigNode(selected);
          setTempData({
            ...selected.data,
            roi:          selected.data?.roi          || [],
            zonePolygons: selected.data?.zonePolygons || [],
            zones:        selected.data?.zones        || [],
          });
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [nodes, copiedNodes, view]);

  const onNodesChange: OnNodesChange = useCallback((chgs) => setNodes((nds) => applyNodeChanges(chgs, nds)), []);
  const onEdgesChange: OnEdgesChange = useCallback((chgs) => setEdges((eds) => applyEdgeChanges(chgs, eds)), []);

  const onConnect = useCallback((params: Connection) => {
    setEdges((eds) => addEdge({
      ...params,
      type: "step",
      animated: false,
      style: { stroke: "#fbc02d", strokeWidth: 2 },
      interactionWidth: 20,
    }, eds));
  }, []);

  // ── Edge style toolbar: line shape (step/straight/smoothstep) + arrowhead direction ──
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const selectedEdge = edges.find((e) => e.id === selectedEdgeId) || null;

  const onEdgeClick = useCallback((event: React.MouseEvent, edge: Edge) => {
    event.stopPropagation();
    setSelectedEdgeId(edge.id);
  }, []);

  const setSelectedEdgeType = (edgeType: "step" | "straight" | "smoothstep" | "default") => {
    if (!selectedEdgeId) return;
    setEdges((eds) => eds.map((e) => (e.id === selectedEdgeId
      ? {
          ...e, type: edgeType,
          // smoothstep's default corner radius (5px) barely reads as
          // "curved" at normal zoom — bump it up so Round looks visibly
          // different from Step instead of just Step with soft corners.
          // "default" is ReactFlow's real bezier curve (a flowing diagonal
          // S-curve) — no pathOptions needed, it's curved by construction.
          pathOptions: edgeType === "smoothstep" ? { borderRadius: 20 } : undefined,
        }
      : e)));
  };

  const setSelectedEdgeDirection = (direction: "none" | "forward" | "backward" | "both") => {
    if (!selectedEdgeId) return;
    setEdges((eds) => eds.map((e) => {
      if (e.id !== selectedEdgeId) return e;
      const arrowColor = (e.style as any)?.stroke || "#fbc02d";
      const size = (e.markerEnd as any)?.width || (e.markerStart as any)?.width || 18;
      const marker = { type: MarkerType.ArrowClosed, width: size, height: size, color: arrowColor };
      return {
        ...e,
        markerEnd: direction === "forward" || direction === "both" ? marker : undefined,
        markerStart: direction === "backward" || direction === "both" ? marker : undefined,
      };
    }));
  };

  const selectedEdgeDirection: "none" | "forward" | "backward" | "both" = selectedEdge
    ? selectedEdge.markerEnd && selectedEdge.markerStart
      ? "both"
      : selectedEdge.markerEnd
      ? "forward"
      : selectedEdge.markerStart
      ? "backward"
      : "none"
    : "none";

  const setSelectedEdgeDash = (dash: "solid" | "dashed") => {
    if (!selectedEdgeId) return;
    setEdges((eds) => eds.map((e) => {
      if (e.id !== selectedEdgeId) return e;
      const { strokeDasharray, ...restStyle } = (e.style as any) || {};
      return {
        ...e,
        style: dash === "dashed" ? { ...restStyle, strokeDasharray: "6 4" } : restStyle,
      };
    }));
  };

  const selectedEdgeDash: "solid" | "dashed" =
    (selectedEdge?.style as any)?.strokeDasharray ? "dashed" : "solid";

  const setSelectedEdgeColor = (hex: string) => {
    if (!selectedEdgeId) return;
    setEdges((eds) => eds.map((e) => {
      if (e.id !== selectedEdgeId) return e;
      const updateMarker = (m: any) => (m ? { ...m, color: hex } : m);
      return {
        ...e,
        style: { ...(e.style as any || {}), stroke: hex },
        markerEnd: updateMarker(e.markerEnd),
        markerStart: updateMarker(e.markerStart),
      };
    }));
  };

  const selectedEdgeColor: string = (selectedEdge?.style as any)?.stroke || "#fbc02d";

  const setSelectedEdgeWidth = (width: number) => {
    if (!selectedEdgeId) return;
    setEdges((eds) => eds.map((e) => (e.id === selectedEdgeId
      ? { ...e, style: { ...(e.style as any || {}), strokeWidth: width } }
      : e)));
  };

  const selectedEdgeWidth: number = (selectedEdge?.style as any)?.strokeWidth || 2;

  const setSelectedEdgeArrowSize = (size: number) => {
    if (!selectedEdgeId) return;
    setEdges((eds) => eds.map((e) => {
      if (e.id !== selectedEdgeId) return e;
      const resize = (m: any) => (m ? { ...m, width: size, height: size } : m);
      return { ...e, markerEnd: resize(e.markerEnd), markerStart: resize(e.markerStart) };
    }));
  };

  const selectedEdgeArrowSize: number =
    (selectedEdge?.markerEnd as any)?.width || (selectedEdge?.markerStart as any)?.width || 18;

  // ── Line style toolbar: color/thickness/dash for a selected Straight Line node ──
  // lineNode selection needs no separate id-tracking state like selectedEdgeId —
  // ReactFlow already keeps each node's own "selected" flag in `nodes` via
  // applyNodeChanges, same pattern already used elsewhere in this file
  // (nodes.find((n) => n.selected)).
  const selectedLineNode = nodes.find((n) => n.selected && n.type === "lineNode") || null;

  const selectedLineDash: "solid" | "dashed" =
    selectedLineNode?.data?.borderStyle === "dashed" ? "dashed" : "solid";
  const selectedLineColor: string = (selectedLineNode?.data?.color as string) || "#555555";
  const selectedLineThickness: number = (selectedLineNode?.data?.thickness as number) ?? 3;
  const selectedLineDirection: "none" | "forward" | "backward" | "both" =
    (selectedLineNode?.data?.direction as any) || "none";
  const selectedLineArrowSize: number = (selectedLineNode?.data?.arrowSize as number) ?? 14;
  const selectedLineCapStyle: "straight" | "round" =
    selectedLineNode?.data?.capStyle === "round" ? "round" : "straight";

  const setSelectedLineDash = (dash: "solid" | "dashed") => {
    if (!selectedLineNode) return;
    setNodes((nds) => nds.map((n) => (n.id === selectedLineNode.id
      ? { ...n, data: { ...n.data, borderStyle: dash } }
      : n)));
  };
  const setSelectedLineColor = (hex: string) => {
    if (!selectedLineNode) return;
    setNodes((nds) => nds.map((n) => (n.id === selectedLineNode.id
      ? { ...n, data: { ...n.data, color: hex } }
      : n)));
  };
  const setSelectedLineThickness = (px: number) => {
    if (!selectedLineNode) return;
    setNodes((nds) => nds.map((n) => (n.id === selectedLineNode.id
      ? { ...n, data: { ...n.data, thickness: px } }
      : n)));
  };
  const setSelectedLineDirection = (direction: "none" | "forward" | "backward" | "both") => {
    if (!selectedLineNode) return;
    setNodes((nds) => nds.map((n) => (n.id === selectedLineNode.id
      ? { ...n, data: { ...n.data, direction } }
      : n)));
  };
  const setSelectedLineArrowSize = (size: number) => {
    if (!selectedLineNode) return;
    setNodes((nds) => nds.map((n) => (n.id === selectedLineNode.id
      ? { ...n, data: { ...n.data, arrowSize: size } }
      : n)));
  };
  const setSelectedLineCapStyle = (style: "straight" | "round") => {
    if (!selectedLineNode) return;
    setNodes((nds) => nds.map((n) => (n.id === selectedLineNode.id
      ? { ...n, data: { ...n.data, capStyle: style } }
      : n)));
  };

  const onDragStart = (event: React.DragEvent, nodeType: string) => {
    event.dataTransfer.setData("application/reactflow", nodeType);
    event.dataTransfer.effectAllowed = "move";
  };

  const onDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    const raw = event.dataTransfer.getData("application/reactflow");
    if (!raw || !reactFlowInstance || !reactFlowWrapper.current) return;
    // Palette entries that share one underlying node "type" but differ by a
    // sub-variant (currently just the 6 Shape entries — Rectangle/Circle/etc.
    // all render via the same shapeNode component) encode it as "type:variant"
    // in the drag payload — see onDragStart's call site in the sidebar below.
    const [type, dragVariant] = raw.split(":");
    if (!type) return;
    const position = reactFlowInstance.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    const valveVariantMap: Record<string, string> = {
      "valve-twoway": "two-way",
      "valve-gate":   "gate",
      "valve-ball":   "ball",
      "valve-butterfly": "butterfly",
      "valve-check":  "check",
    };
    const newNode: Node = {
      id: `${type}-${Date.now()}`,
      type,
      position,
      zIndex: type === "groupNode" || type === "zoneNode" ? -1 : 1,
      ...(type === "lineNode" ? { style: { width: 150, height: 10 } } : {}),
      ...(type === "groupNode" || type === "zoneNode" ? { style: { width: 200, height: 150 } } : {}),
      ...(type === "shapeNode" ? { style: { width: 140, height: 90 } } : {}),
      data: {
        active: true,
        color: "#fbc02d",
        text: "",
        fontSize: "16px",
        ...(type === "shapeNode" && dragVariant ? { shapeVariant: dragVariant } : {}),
        ...(valveVariantMap[type] ? { variant: valveVariantMap[type], valveState: "closed" } : {}),},
    };
    setNodes((nds) => nds.concat(newNode));
  }, [reactFlowInstance]);

  const onNodeContextMenu = (event: React.MouseEvent, node: Node) => {
    event.preventDefault();
    setMenuAnchor({ x: event.clientX, y: event.clientY, node });
  };

  const handleMenuClose = () => setMenuAnchor(null);

  const deleteNode = () => {
    if (menuAnchor) {
      setNodes((nds) => nds.filter((n) => n.id !== menuAnchor.node.id));
      setEdges((eds) => eds.filter((e) => e.source !== menuAnchor.node.id && e.target !== menuAnchor.node.id));
    }
    handleMenuClose();
  };

  const openConfig = () => {
    if (menuAnchor) {
      setConfigNode(menuAnchor.node);
      setTempData({
        ...menuAnchor.node.data,
        roi:          menuAnchor.node.data?.roi          || [],
        zonePolygons: menuAnchor.node.data?.zonePolygons || [],
        zones:        menuAnchor.node.data?.zones        || [],
      });
      setPendingModelFiles([]);
    }
    handleMenuClose();
  };

const saveConfig = () => {
  if (configNode) {
    const CANVAS_W = 800;
    const CANVAS_H = 450;

    const calculatedZones = (tempData.zonePolygons || []).map((zp: ZonePolygon) => {
      const xValues = zp.points.map((p: { x: number; y: number }) => p.x);
      const yValues = zp.points.map((p: { x: number; y: number }) => p.y);
      return {
        name: zp.name,
        points: zp.points,
        color: zp.color || ZONE_COLOR_PALETTE[0],
        x_min: Math.min(...xValues),
        y_min: Math.min(...yValues),
        x_max: Math.max(...xValues),
        y_max: Math.max(...yValues),
      };
    });

    const isValve = configNode.type === "valve-twoway" || configNode.type === "valve-gate";
    const valveData = isValve
      ? {
          gwSelFolder,
          gwSelFile,
          gwContent,  
          gwFilename,
        }
      : {};

    const updatedNode = {
      ...configNode,
      data: {
        ...tempData,
        ...valveData,  // ← merge ทับ
        roi: tempData.roi || [],
        zonePolygons: tempData.zonePolygons || [],
        zones: calculatedZones,
        canvas_w: CANVAS_W,
        canvas_h: CANVAS_H,
      },
    };

    setNodes((nds) =>
      nds.map((node) => (node.id === configNode.id ? updatedNode : node))
    );

    // Any models picked in this session (staged, not yet sent — see
    // pendingModelFiles) upload now, on Save, not back when they were
    // picked. Sequential so modelUploading/the snackbars read as one
    // batch instead of overlapping if more than one was staged.
    if (pendingModelFiles.length > 0 && tempData.ipAddress) {
      const ip = tempData.ipAddress;
      const files = pendingModelFiles;
      setPendingModelFiles([]);
      (async () => {
        for (const file of files) {
          await uploadDeviceModel(ip, file);
        }
      })();
    }

    setConfigNode(null);
    setIsConnected(false);
    setCurrentZoneName(null);
  }
};

  const exportToJson = useCallback(() => {
    const data = { nodes, edges };
    const jsonString = JSON.stringify(data, null, 2);
    const blob = new Blob([jsonString], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = currentFilename || `scada-config-${Date.now()}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }, [nodes, edges, currentFilename]);

  const importFromJson = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const result = e.target?.result as string;
        const { nodes: importedNodes, edges: importedEdges } = JSON.parse(result);
        if (importedNodes) setNodes(importedNodes);
        if (importedEdges) setEdges(importedEdges);
      } catch (error) {
        showSnackbar("ไฟล์ JSON ไม่ถูกต้อง","warning");
      }
    };
    reader.readAsText(file);
    event.target.value = "";
  }, []);

  const [loadingApply, setLoadingApply] = useState<boolean>(false);
  const [applyDialogOpen, setApplyDialogOpen] = useState(false);
  const [applyDeploy, setApplyDeploy] = useState(true);
  const [selectedServiceAiIds, setSelectedServiceAiIds] = useState<Set<string>>(new Set());

  const openApplyDialog = () => {
    const ids = new Set(
      nodes.filter((n) => n.type === "serviceAi" && n.data?.ipAddress).map((n) => n.id)
    );
    setSelectedServiceAiIds(ids);
    setApplyDialogOpen(true);
  };

const handleApply = async (opts: { deploy: boolean; selectedIds: Set<string> }) => {
    setLoadingApply(true);
    const rawName = currentFilename
      ? currentFilename.replace(".json", "")
      : projectName.trim();

    if (!rawName) {
      setLoadingApply(false);
      return showSnackbar("กรุณาตั้งชื่อโปรเจกต์ก่อน", "info");
    }
    const nameToUse = rawName.replace(/\s+/g, "_");

    try {
      // Model upload used to happen here (staged via a General-tab field,
      // sent as part of Apply) — that field is gone now. Models are added
      // directly on the serviceAi node's General tab (pendingModelFiles,
      // uploaded on that dialog's own SAVE via uploadDeviceModel), not as
      // part of this whole-diagram Apply flow. serviceAiNodes is still
      // needed below for the deploy/config-push steps.
      const serviceAiNodes = nodes.filter((node) => node.type === "serviceAi");

      // ── 2. Save to DB ──
      // process is only sent when creating a brand-new diagram (the
      // department picker in the Project Name dialog only applies there).
      // Re-saving an existing diagram's content must NOT silently move it to
      // whatever department newDiagramProcess currently holds — moving an
      // existing diagram to another department is a separate, explicit
      // action from the diagram list (superadmin only).
      const saveRes = await fetch("/api/scada-files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({
          filename: nameToUse,
          nodes,
          edges,
          ...(currentFilename ? {} : { process: newDiagramProcess }),
        }),
      });
      if (!saveRes.ok) {
        const err = await saveRes.json();
        throw new Error(err.error || "Save to DB failed");
      }

      // ── 3. Camera upsert + handleConfirmConfig + deploy ทำพร้อมกัน (หลัง model upload เสร็จแล้ว) ──
      const gstreamNodes = nodes.filter((node) => node.type === "gstream");
      const cameraUpsertPromise = Promise.allSettled(
        gstreamNodes.map(async (node) => {
          const d = node.data;
          if (!d.cameraName) return;
          const zoneNames: string[] = ((d.zonePolygons as ZonePolygon[]) || [])
            .map((zp: ZonePolygon) => zp.name)
            .filter(Boolean);
          const cameraPayload = {
            ID_CAMERA: node.id,
            PROCESS: d.location,
            ZONE: zoneNames,
            DESCRIPTION: nameToUse,
            LOCATION_GROUP: d.location,
            LOCATION_CAMERA: d.location || "",
            CAMERA_NAME: d.cameraName || "",
            RSTP_URL: d.rtspUrl || "",
            IP_ADDRESS: d.ip || "",
            PORT: 554,
            USERNAME: d.username || "",
            PASSWORD: d.password || "",
            MANUFACTURER: d.manufacturer || "",
            MODEL: d.model || "",
            FPS: 25,
            ACTIVE: 1,
            CREATE_UPDATE: new Date().toISOString(),
          };
          await cameraManagement({ action: "upsert", data: cameraPayload });
        })
      );

      const valveNodes = nodes.filter(
        (n) => n.type === "valve-twoway" || n.type === "valve-gate"
      );
      const serviceAiIps = nodes
        .filter((n) => n.type === "serviceAi")
        .map((n) => n.data?.ipAddress as string)
        .filter(Boolean);

      // แต่ละ serviceAi deploy ด้วย sourceFolder ของตัวเอง (per-node source selection)
      const deployPromise = (() => {
        if (!opts.deploy) return Promise.resolve();
        const deployTargets = serviceAiNodes
          .filter((n) => n.data?.ipAddress && n.data?.sourceFolder && opts.selectedIds.has(n.id))
          .map((n) => ({ folder: n.data.sourceFolder as string, ip: n.data.ipAddress as string }));
        if (deployTargets.length === 0) return Promise.resolve();
        showSnackbar(`Deploying to ${deployTargets.length} machine(s)...`, "info");
        return Promise.allSettled(
          deployTargets.map(async ({ folder, ip }) => {
            try {
              const res = await fetch(`${BACKEND_URL}/api/gateway/deploy`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ folder, target_ip: ip, mode: "run" }),
              });
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              showSnackbar(`Deploy ${folder} → ${ip}: OK`, "success");
            } catch (e) {
              showSnackbar(`Deploy ${folder} → ${ip}: Failed`, "error");
            }
          })
        );
      })();

      const selectedIps = opts.deploy
        ? serviceAiNodes
            .filter((n) => opts.selectedIds.has(n.id) && n.data?.ipAddress)
            .map((n) => n.data.ipAddress as string)
        : [];
      const confirmConfigPromise = handleConfirmConfig({
        nodes,
        edges,
        projectName: nameToUse,
        selectedIps,
      });

      // รอทุก task พร้อมกัน (model upload เสร็จแล้วแน่นอน)
      await Promise.allSettled([
        cameraUpsertPromise,
        deployPromise,
        confirmConfigPromise,
      ]);

      setCurrentFilename(`${nameToUse}.json`);
      // projectKey (fixed prop) takes priority; falls back to whatever was
      // picked via the standalone page's "New Diagram" project picker above.
      const linkKey = projectKey || linkedProjectKeyForNewDiagram;
      if (linkKey) {
        linkDiagramToProject(linkKey, `${nameToUse}.json`);
        if (projectKey) setLinkedDiagramNames(getLinkedDiagramNames(projectKey));
      }
      showSnackbar(`Deploy "${nameToUse}" success!`, "success");
      setProjectDialogOpen(false);
    } catch (error: any) {
      console.error("Error applying config:", error);
      showSnackbar(error.message || "Error connecting to server", "error");
    } finally {
      setLoadingApply(false);
    }
  };

  const getConnectedServiceAiIp = (targetNode?: Node | null): string | null => {
    const node = targetNode ?? configNode;
    if (!node) return null;
    const connectedEdges = edges.filter((edge) => edge.source === node.id || edge.target === node.id);
    for (const edge of connectedEdges) {
      const otherNodeId = edge.source === node.id ? edge.target : edge.source;
      const otherNode = nodes.find((n) => n.id === otherNodeId);
      if (otherNode?.type === "serviceAi") {
        const ip = otherNode.data?.ipAddress;
        return typeof ip === "string" && ip ? ip : null;
      }
    }
    return null;
  };
  
  const getConnectedServiceAiNode = (targetNode?: Node | null): Node | null => {
    const node = targetNode ?? configNode;
    if (!node) return null;
    const connectedEdges = edges.filter((edge) => edge.source === node.id || edge.target === node.id);
    for (const edge of connectedEdges) {
      const otherNodeId = edge.source === node.id ? edge.target : edge.source;
      const otherNode = nodes.find((n) => n.id === otherNodeId);
      if (otherNode?.type === "serviceAi") return otherNode;
    }
    return null;
  };

  // ── General tab (serviceAi) / Model picker (gstream) — both fetch the same
  // device's model list, just from different node types' dialogs. The model
  // list lives on the General tab (the default tab) now, so it fetches
  // whenever the serviceAi dialog is open with an IP set, regardless of tab.
  useEffect(() => {
    if (configNode?.type === "serviceAi" && tempData.ipAddress) {
      fetchDeviceModels(tempData.ipAddress);
      return;
    }
    if (configNode?.type === "gstream") {
      const aiIp = getConnectedServiceAiIp();
      if (aiIp) fetchDeviceModels(aiIp);
      else setDeviceModels([]);
    }
  }, [configNode?.id, configNode?.type, tempData.ipAddress, edges, fetchDeviceModels]);

  // ── Database node: the diagram's SAVED config (tempData, already populated
  // from configNode.data the moment the dialog opened) is this project's
  // canonical "which DB does it use" — a single, project-level setting, not
  // tied to any one device being reachable. The connected device is only
  // asked as a SYNC CHECK: if it's reachable and reports something different,
  // that's surfaced as a mismatch instead of silently overwriting what's
  // saved here — otherwise the fields would flip to whatever one arbitrary
  // connected device happens to report, or go blank the moment that specific
  // device is offline, which is the opposite of "one project, one database."
  useEffect(() => {
    if (configNode?.type !== "database") return;
    setDbConfigMismatch(null);
    const ip = getConnectedServiceAiIp();
    if (!ip) return;
    setDbConfigStatus((s) => ({ ...s, loading: true, loadError: null }));
    fetch(`/api/gateway-db-config?ip=${encodeURIComponent(ip)}`, { headers: getAuthHeaders() })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data?.error || `Device returned ${r.status}`);
        if (!data?.config) return;
        setTempData((prev: any) => {
          const hasSaved = !!(prev.dbServer || prev.dbName || prev.dbUser);
          if (!hasSaved) {
            // Nothing saved on this project yet — adopt the connected
            // device's config as the starting point for this project.
            return {
              ...prev,
              dbServer: data.config.SERVER ?? "",
              dbName: data.config.DATABASE ?? "",
              dbUser: data.config.UID ?? "",
            };
          }
          const differs =
            (data.config.SERVER && data.config.SERVER !== prev.dbServer) ||
            (data.config.DATABASE && data.config.DATABASE !== prev.dbName) ||
            (data.config.UID && data.config.UID !== prev.dbUser);
          if (differs) {
            setDbConfigMismatch(
              `Device ${ip} is currently configured differently from what's saved for this project. ` +
              `Push to Device to make it match this project's config, or update the fields below and Save if this project's config should change.`
            );
          }
          return prev;
        });
      })
      .catch((e: any) => {
        setDbConfigStatus((s) => ({ ...s, loadError: e?.message || "Failed to load config from device" }));
        // Device unreachable and nothing saved on this diagram node yet — fall
        // back to this app's known factory defaults (config/settings.py's
        // _DB_CONFIG_DEFAULT) so the fields aren't just blank; every device
        // starts on these unless its own db_config.json overrides them, so
        // it's a real, usable starting point, not a guess. Never applies once
        // ANY value has been saved on this node — real saved data always wins.
        setTempData((prev: any) => ({
          ...prev,
          dbServer: prev.dbServer || "10.88.61.33,1433",
          dbName: prev.dbName || "FA_Machine_Learning",
          dbUser: prev.dbUser || "sa",
        }));
      })
      .finally(() => setDbConfigStatus((s) => ({ ...s, loading: false })));
  }, [configNode?.id]);

  // serviceAi node: same live DB config, but read-only — just so the Detection
  // Logic editor can show which real SQL Server/database ctx.db.insert() and
  // ctx.recording.tag() actually write to.
  useEffect(() => {
    // Clear immediately on every node switch, before the fetch — same
    // stale-cross-device-data concern as detectionConfig/detectionLogicCode.
    setConnectedDbInfo(null);
    setConnectedDbInfoError(null);
    if (configNode?.type !== "serviceAi") return;
    const ip = (tempData.ipAddress || "").trim();
    if (!ip) return;
    fetch(`/api/gateway-db-config?ip=${encodeURIComponent(ip)}`, { headers: getAuthHeaders() })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data?.error || `Device returned ${r.status}`);
        setConnectedDbInfo(data?.config ? {
          SERVER: data.config.SERVER ?? "", DATABASE: data.config.DATABASE ?? "", UID: data.config.UID ?? "",
        } : null);
      })
      .catch((e: any) => setConnectedDbInfoError(e?.message || "Failed to load DB config from device"));
  }, [configNode?.id]);

  const buildDbConfigPayload = (ip: string) => ({
    ip,
    SERVER: tempData.dbServer || "",
    DATABASE: tempData.dbName || "",
    UID: tempData.dbUser || "",
    PWD: tempData.dbPass || "",
  });

  const testDbConfigOnDevice = async () => {
    const ip = getConnectedServiceAiIp();
    if (!ip) {
      await showAlert("Connect this Database node to an AI Service node first — that's how the app knows which device to talk to.");
      return;
    }
    setDbConfigStatus((s) => ({ ...s, testing: true }));
    try {
      const res = await fetch("/api/gateway-db-config/test", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(buildDbConfigPayload(ip)),
      });
      const data = await res.json();
      await showAlert(data?.ok ? `✓ ${data.message || "Connected successfully"}` : `✗ ${data?.message || "Connection failed"}`);
    } catch (e: any) {
      await showAlert(`✗ ${e?.message || "Request failed"}`);
    } finally {
      setDbConfigStatus((s) => ({ ...s, testing: false }));
    }
  };

  const pushDbConfigToDevice = async () => {
    const ip = getConnectedServiceAiIp();
    if (!ip) {
      await showAlert("Connect this Database node to an AI Service node first — that's how the app knows which device to talk to.");
      return;
    }
    setDbConfigStatus((s) => ({ ...s, saving: true }));
    try {
      const res = await fetch("/api/gateway-db-config", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify(buildDbConfigPayload(ip)),
      });
      const data = await res.json();
      if (res.ok) {
        setTempData((prev: any) => ({ ...prev, dbPass: "" }));
        await showAlert("Saved to device. Takes effect on the next database connection — no restart needed.");
      } else {
        await showAlert(`✗ ${data?.error || "Failed to save"}`);
      }
    } catch (e: any) {
      await showAlert(`✗ ${e?.message || "Request failed"}`);
    } finally {
      setDbConfigStatus((s) => ({ ...s, saving: false }));
    }
  };

  // Reset to the General tab whenever a different node's dialog opens.
  useEffect(() => { setServiceAiTab("general"); }, [configNode?.id]);

  // ── Detection Settings (serviceAi node): load on open, save ──────────────
  useEffect(() => {
    // Clear immediately on every node switch — BEFORE the fetch, and
    // regardless of whether it succeeds — so a different device's leftover
    // settings can never be shown (or accidentally Saved) against this node.
    setDetectionConfig(null);
    if (configNode?.type !== "serviceAi") return;
    const ip = (tempData.ipAddress || "").trim();
    if (!ip) {
      // Not connected yet — still show editable fields seeded with defaults,
      // instead of a blank tab. Save already requires a real IP, so this is
      // purely for previewing/pre-filling before the device is wired up.
      setDetectionConfig(DETECTION_CONFIG_DEFAULT);
      return;
    }
    setDetectionConfigStatus((s) => ({ ...s, loading: true, loadError: null }));
    fetch(`/api/gateway-detection-config?ip=${encodeURIComponent(ip)}`, { headers: getAuthHeaders() })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data?.error || `Device returned ${r.status}`);
        setDetectionConfig(data?.config ?? DETECTION_CONFIG_DEFAULT);
      })
      .catch((e: any) => {
        setDetectionConfigStatus((s) => ({ ...s, loadError: e?.message || "Failed to load detection settings from device" }));
        // Device unreachable — fall back to defaults so the tab still shows
        // editable fields instead of sitting blank behind the error above.
        setDetectionConfig(DETECTION_CONFIG_DEFAULT);
      })
      .finally(() => setDetectionConfigStatus((s) => ({ ...s, loading: false })));
  }, [configNode?.id]);

  const saveDetectionConfig = async () => {
    const ip = (tempData.ipAddress || "").trim();
    if (!ip || !detectionConfig) { await showAlert("Set the Service IP Address first — that's the device these settings apply to."); return; }
    setDetectionConfigStatus((s) => ({ ...s, saving: true }));
    try {
      const res = await fetch("/api/gateway-detection-config", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ ip, ...detectionConfig }),
      });
      const data = await res.json();
      if (res.ok) {
        setDetectionConfig(data?.config ?? detectionConfig);
        await showAlert("Saved. Takes effect on the next detection — no restart needed.");
      } else {
        await showAlert(`✗ ${data?.error || "Failed to save"}`);
      }
    } catch (e: any) {
      await showAlert(`✗ ${e?.message || "Request failed"}`);
    } finally {
      setDetectionConfigStatus((s) => ({ ...s, saving: false }));
    }
  };

  // Which project's detection_logic script this is — the same project a
  // camera's config gets tagged with on Save/Push (see save-config's
  // deployToServiceAi → project_name). "" means the legacy single global
  // script every device used before multi-project support existed.
  const getCurrentProjectName = () => (currentFilename || "").replace(/\.json$/i, "").trim();

  // ── Detection Logic RAW FILE (serviceAi node): pure per-device — this
  // node's own IP maps 1:1 to its own file. Edit device A, hit Save, only
  // device A's file changes; nothing is shared or inherited from anywhere
  // else. A device with no file yet (unreachable, not installed on-site,
  // or a brand-new node) just starts from the plain print(payload) stub. ──
  useEffect(() => {
    if (configNode?.type !== "serviceAi" || serviceAiTab !== "detectionLogic") return;
    const folder = tempData.sourceFolder || "";
    const ip = (tempData.ipAddress || "").trim();
    setGwLoadOk(false);
    if (!folder || !ip) {
      // No backend folder / no IP yet — nothing to load/save from disk
      // until both are set (that's what computes the path).
      setGwSelFile("");
      setGwContent(PROJECT_LOGIC_TEMPLATE);
      setGwFilename("detection_logic.py");
      setGwDirty(false);
      return;
    }
    const relPath = `${folder}/detection/devices/${ipSlug(ip)}/detection_logic.py`;
    const projectPath = `${folder}/detection/projects/${projectSlug(getCurrentProjectName())}/detection_logic.py`;
    const readFile = (p: string) =>
      fetch(`${BACKEND_URL}/api/gateway/file/read`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rel_path: p }),
      });
    setGwSelFolder(folder);
    setGwSelFile(relPath); // Save always targets THIS device's own file, whatever's shown below
    setGwFileLoading(true);
    setGwContent("");
    setGwDirty(false);

    (async () => {
      try {
        const res = await readFile(relPath);
        if (res.status !== 404) {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          setGwContent(data.content);
          setGwFilename(data.filename);
          setGwLoadOk(true);
          return;
        }
        // No file for THIS device yet — that doesn't mean nothing's running:
        // the project's shared code is what's actually active for it right
        // now (same fallback the device itself uses at runtime). Load that
        // for display instead of a blank stub, so Save-without-editing can
        // never accidentally deploy empty/broken logic over a device that
        // was already working correctly.
        const res2 = await readFile(projectPath);
        if (res2.status === 404) {
          // Nothing anywhere yet — genuinely a fresh/never-configured setup.
          setGwContent(PROJECT_LOGIC_TEMPLATE);
          setGwFilename("detection_logic.py");
          setGwLoadOk(true);
          return;
        }
        if (!res2.ok) throw new Error(`HTTP ${res2.status}`);
        const data2 = await res2.json();
        setGwContent(data2.content);
        setGwFilename(data2.filename);
        setGwLoadOk(true);
      } catch (e) {
        // Network/other failure — gwLoadOk stays false, keeping Save
        // disabled, so a stale/unrelated value can never get written over
        // this device's real file.
        showSnackbar(`Read failed: ${e}`, "error");
      } finally {
        setGwFileLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configNode?.id, serviceAiTab, tempData.sourceFolder, tempData.ipAddress]);

  // Live incoming payloads for the Detection Logic tab — print() inside the
  // raw file goes to the device's own console (invisible from the browser),
  // so this is the actual way to see real data while writing code. Opt-in
  // only (dlLiveOn toggle button) — an always-on SSE connection would burn
  // bandwidth for every camera on the device the whole time this dialog is
  // open, whether anyone's looking at it or not. Reuses the device's
  // existing /mqtt/stream/<camera> SSE route (ALL = every camera on this
  // device), same one the gstream node's live-log panel uses elsewhere —
  // separate state here since that one's tied to a single camera + video
  // preview.
  const [dlLivePayloads, setDlLivePayloads] = useState<any[]>([]);
  const [dlLiveOn, setDlLiveOn] = useState(false);
  useEffect(() => {
    // Turn itself off whenever the tab/node changes so re-opening never
    // silently resumes a stream the user isn't looking at anymore.
    setDlLiveOn(false);
  }, [configNode?.id, serviceAiTab]);
  useEffect(() => {
    if (!dlLiveOn || configNode?.type !== "serviceAi" || serviceAiTab !== "detectionLogic") return;
    const ip = (tempData.ipAddress || "").trim();
    if (!ip) return;
    setDlLivePayloads([]);
    const es = new EventSource(`http://${ip}:8000/mqtt/stream/ALL`);
    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.event === "connected") return;
        setDlLivePayloads((prev) => [...prev, data].slice(-30));
      } catch {}
    };
    es.onerror = () => es.close();
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dlLiveOn, configNode?.id, serviceAiTab, tempData.ipAddress]);

  // Test Run for the RAW per-project editor — sends the CODE IN THE EDITOR
  // (not the saved file, works before Save) to the device, which executes
  // decide_status() for real against a sample payload with stdout captured
  // (print(payload) becomes visible below) and only PREVIEWS the args
  // insert_detection_to_db would receive — never actually calls it, so
  // Test Run can never write to the real database.
  const [dlTestStatus, setDlTestStatus] = useState<{ testing: boolean }>({ testing: false });
  const [dlTestResult, setDlTestResult] = useState<{
    status: string | null; insert_defined: boolean; insert_would_call_with: any;
    error: string | null; logs: string[];
  } | null>(null);

  const testProjectDetectionLogic = async () => {
    const ip = (tempData.ipAddress || "").trim();
    if (!ip) { await showAlert("Set the Service IP Address first — that's the device this runs against."); return; }
    setDlTestStatus({ testing: true });
    setDlTestResult(null);
    try {
      const res = await fetch("/api/gateway-detection-logic-project/test", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ ip, code: gwContent }),
      });
      const data = await res.json();
      if (res.ok) {
        setDlTestResult(data);
      } else {
        setDlTestResult({ status: null, insert_defined: false, insert_would_call_with: null, error: data?.error || "Test failed", logs: [] });
      }
    } catch (e: any) {
      setDlTestResult({ status: null, insert_defined: false, insert_would_call_with: null, error: e?.message || "Request failed", logs: [] });
    } finally {
      setDlTestStatus({ testing: false });
    }
  };

  // ── Detection Logic editor (serviceAi node): load on open, save, test-run ──
  useEffect(() => {
    // Clear immediately on every node switch — BEFORE the fetch, and
    // regardless of whether it succeeds — so a different device's leftover
    // code can never be shown (or accidentally Saved) against this node.
    setDetectionLogicCode("");
    setDetectionLogicTestResult(null);
    if (configNode?.type !== "serviceAi") return;
    const ip = (tempData.ipAddress || "").trim();
    if (!ip) return;
    setDetectionLogicStatus((s) => ({ ...s, loading: true, loadError: null }));
    const project = getCurrentProjectName();
    const qs = project ? `&project=${encodeURIComponent(project)}` : "";
    fetch(`/api/gateway-detection-logic?ip=${encodeURIComponent(ip)}${qs}`, { headers: getAuthHeaders() })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data?.error || `Device returned ${r.status}`);
        // Nothing saved on this device yet → start from the tiny default
        // instead of a blank box, so there's nothing to click first.
        setDetectionLogicCode(data?.code || DETECTION_LOGIC_DEFAULT);
      })
      .catch((e: any) => {
        setDetectionLogicStatus((s) => ({ ...s, loadError: e?.message || "Failed to load detection logic from device" }));
        // Couldn't confirm what's actually saved on this device — fall back
        // to the default as real, editable text (not just a placeholder) so
        // there's something genuinely there to type into and Save; the error
        // message above makes clear this isn't a live copy of the device's code.
        setDetectionLogicCode(DETECTION_LOGIC_DEFAULT);
      })
      .finally(() => setDetectionLogicStatus((s) => ({ ...s, loading: false })));
  }, [configNode?.id]);

  const saveDetectionLogic = async () => {
    const ip = (tempData.ipAddress || "").trim();
    if (!ip) { await showAlert("Set the Service IP Address first — that's the device this code will run on."); return; }
    setDetectionLogicStatus((s) => ({ ...s, saving: true }));
    try {
      const res = await fetch("/api/gateway-detection-logic", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({ ip, code: detectionLogicCode, project: getCurrentProjectName() }),
      });
      const data = await res.json();
      if (res.ok) {
        await showAlert("Saved. Takes effect on the next detection — no restart needed.");
      } else {
        await showAlert(`✗ ${data?.error || "Failed to save"}`);
      }
    } catch (e: any) {
      await showAlert(`✗ ${e?.message || "Request failed"}`);
    } finally {
      setDetectionLogicStatus((s) => ({ ...s, saving: false }));
    }
  };

  // ── Copy this node's Detection Logic to other AI Service nodes ─────────────
  // Reuses the exact same /api/gateway-detection-logic POST as the regular
  // Save button above — just fired at multiple device IPs at once instead of
  // one, so there's no new backend behavior, just fewer clicks.
  const [bulkCopyDialogOpen, setBulkCopyDialogOpen] = useState(false);
  const [bulkCopyTargetIds, setBulkCopyTargetIds] = useState<Set<string>>(new Set());
  const [bulkCopyStatus, setBulkCopyStatus] = useState<{ saving: boolean }>({ saving: false });

  const bulkCopyDetectionLogic = async () => {
    const targets = nodes.filter((n) => bulkCopyTargetIds.has(n.id) && n.data?.ipAddress);
    if (targets.length === 0) return;
    setBulkCopyStatus({ saving: true });
    const project = getCurrentProjectName();
    const results = await Promise.allSettled(
      targets.map(async (n) => {
        const ip = (n.data!.ipAddress as string).trim();
        const res = await fetch("/api/gateway-detection-logic", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...getAuthHeaders() },
          body: JSON.stringify({ ip, code: detectionLogicCode, project }),
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error(data?.error || `${ip} returned ${res.status}`);
        }
        return ip;
      })
    );
    setBulkCopyStatus({ saving: false });
    const failed = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed.length === 0) {
      await showAlert(`✓ Copied to ${targets.length} node${targets.length > 1 ? "s" : ""}.`);
      setBulkCopyDialogOpen(false);
      setBulkCopyTargetIds(new Set());
    } else {
      await showAlert(
        `Copied to ${targets.length - failed.length}/${targets.length} node(s). Failed:\n` +
        failed.map((f) => `✗ ${f.reason?.message || f.reason}`).join("\n")
      );
    }
  };

  const testDetectionLogic = async () => {
    const ip = (tempData.ipAddress || "").trim();
    if (!ip) { await showAlert("Set the Service IP Address first — that's the device this code will run on."); return; }
    setDetectionLogicStatus((s) => ({ ...s, testing: true }));
    setDetectionLogicTestResult(null);
    try {
      // Send sample context/payload explicitly rather than relying on the device's
      // own SAMPLE_* fallbacks — a device still running an older deploy may be
      // missing fields, which would make Test Run fail for reasons unrelated to
      // the user's own code.
      const recording_gate_context = {
        camera: "CAM01", object: "person", zone: "", track_id: 3, event: "any_detection",
      };
      const decision_context = {
        camera: "CAM01", object: "person", zone: "Zone1",
        track_id: 3, duration_sec: 4.2, source: "live_threshold",
      };
      const payload = {
        camera: "CAM01", object: "person", zone: "Zone1", status: "OK",
        track_id: 3, duration_sec: 4.2,
        video_name: "/video/CAM01/20260709_101530.mp4",
        ip_address: "http://192.168.91.238:8000",
        timestamp: new Date().toISOString(),
      };
      const res = await fetch("/api/gateway-detection-logic/test", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({
          ip, code: detectionLogicCode,
          recording_gate_context, decision_context, payload,
          default_should_start: true,
          default_status: "OK",
        }),
      });
      const data = await res.json();
      setDetectionLogicTestResult({
        recording_gate: data.recording_gate ?? null,
        decision: data.decision ?? null,
        after_detection: data.after_detection ?? null,
        error: data.error || null,
        sent: { recording_gate_context, decision_context, payload },
      });
    } catch (e: any) {
      setDetectionLogicTestResult({ recording_gate: null, decision: null, after_detection: null, error: e?.message || "Request failed", sent: null });
    } finally {
      setDetectionLogicStatus((s) => ({ ...s, testing: false }));
    }
  };

  useEffect(() => {
    if (configNode && tempData.rtspUrl) {
      const timer = setTimeout(() => { testConnection(); }, 500);
      return () => clearTimeout(timer);
    }
  }, [configNode?.id]);

  const testConnection = async () => {
    if (!tempData.rtspUrl) return showSnackbar("กรุณากรอก RTSP URL", "warning");
  
    setIsTesting(true);
    setIsConnected(false);
  
    const proxyUrl = `/api/rtsp-proxy?url=${encodeURIComponent(tempData.rtspUrl)}`;
    const connectedAiIp = getConnectedServiceAiIp();
    const aiUrl = connectedAiIp
      ? `http://${connectedAiIp}:8000/rtsp/test?url=${encodeURIComponent(tempData.rtspUrl)}`
      : null;
  
    // สร้าง array ของ promise แต่ละตัว wrap ไว้ให้ resolve เป็น { ok, blob, source } หรือ reject
    const makeAttempt = async (url: string, source: "proxy" | "ai") => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${source} failed: ${res.status}`);
      const blob = await res.blob();
      return { blob, source };
    };
  
    const attempts = [makeAttempt(proxyUrl, "proxy")];
    if (aiUrl) attempts.push(makeAttempt(aiUrl, "ai"));
  
    try {
      // race — อันไหนสำเร็จก่อนได้ก่อน
      const { blob, source } = await Promise.any(attempts);
      const objectUrl = URL.createObjectURL(blob);
      setStreamImageUrl(objectUrl);
      setIsConnected(true);
      console.log(`[testConnection] connected via: ${source}`);
    } catch {
      showSnackbar("ไม่สามารถเชื่อมต่อกล้องได้ (ทั้ง proxy และ AI)", "error");
    } finally {
      setIsTesting(false);
    }
  };

  const handleCanvasContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    if (!isConnected) return;
    if (drawMode === "ROI") {
      const currentRoi = [...(tempData.roi || [])];
      if (currentRoi.length > 0) { 
        currentRoi.pop(); 
        setTempData({ ...tempData, roi: currentRoi }); 
      }
    } else if (currentZoneName) {
      const currentPolygons = [...(tempData.zonePolygons || [])];
      const zoneIndex = currentPolygons.findIndex(z => z.name === currentZoneName);
      if (zoneIndex !== -1 && currentPolygons[zoneIndex].points.length > 0) {
        currentPolygons[zoneIndex].points.pop();
        setTempData({ ...tempData, zonePolygons: currentPolygons });
      }
    }
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isConnected) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
  
    const rect = canvas.getBoundingClientRect(); // ขนาดที่ CSS render จริง (CSS px)
  
    // normalize เป็น 0.0 - 1.0 ของขนาดที่แสดงผล
    const ratioX = (e.clientX - rect.left) / rect.width;
    const ratioY = (e.clientY - rect.top) / rect.height;
  
    // แปลงกลับเป็น canvas intrinsic coordinate (width=800, height=450 ที่ set ไว้)
    const x = Math.round(ratioX * canvas.width);
    const y = Math.round(ratioY * canvas.height);
  
    if (drawMode === "ROI") {
      setTempData({ ...tempData, roi: [...(tempData.roi || []), { x, y }] });
    } else if (currentZoneName) {
      const currentPolygons = [...(tempData.zonePolygons || [])];
      const zoneIndex = currentPolygons.findIndex((z: ZonePolygon) => z.name === currentZoneName);
      if (zoneIndex !== -1) {
        currentPolygons[zoneIndex].points.push({ x, y });
        setTempData({ ...tempData, zonePolygons: currentPolygons });
      }
    }
  };
  
useEffect(() => {
  if (!isRunMode) {
    healthSseRef.current?.close();
    healthSseRef.current = null;
    return;
  }

  const projectName = currentFilename
    ?.replace(".json", "")
    .trim()
    .replace(/\s+/g, "_");
console.log("[health] project:", projectName);
  if (!projectName) return;

  const es = new EventSource(
    `/api/scada-health-stream?project=${encodeURIComponent(projectName)}`
  );
  healthSseRef.current = es;

  es.onmessage = (event) => {
    try {
      // /api/scada-health-stream now sends { health, status } — status is
      // for the "converting" blue dot on /index/scada-ai; this editor
      // preview doesn't render that yet, only unpack health same as before.
      const parsed = JSON.parse(event.data);
      const health: Record<string, boolean> = parsed?.health || {};
      setNodes((nds) =>
        nds.map((node) => {
          if (node.type === "serviceAi") {
            const hasIp = !!node.data?.ipAddress;
            // ไม่มี IP → เทา | มี IP: อยู่ใน health → ใช้ค่า | ไม่อยู่ → false (แดง)
            const newOnline = !hasIp ? null : node.id in health ? health[node.id] : false;
            if (node.data.isOnline === newOnline) return node;
            return { ...node, data: { ...node.data, isOnline: newOnline } };
          }
          if (node.type === "gstream") {
            const hasIp = !!node.data?.ip;
            const newOnline = !hasIp ? null : node.id in health ? health[node.id] : false;
            if (node.data.isOnline === newOnline) return node;
            return { ...node, data: { ...node.data, isOnline: newOnline } };
          }
          if (node.type === "tagNode") {
            const trackNumber = node.data?.trackNumber as string | undefined;
            if (!trackNumber) {
              if (node.data.isOnline === null) return node;
              return { ...node, data: { ...node.data, isOnline: null } };
            }
            const hashIdx = trackNumber.indexOf(" #");
            if (hashIdx > -1) {
              const cameraIp = trackNumber.slice(hashIdx + 2);
              const matchGstream = nds.find(
                (n) => n.type === "gstream" && n.data?.ip === cameraIp
              );
              const newOnline = !matchGstream?.data?.ip ? null
                : matchGstream.id in health ? health[matchGstream.id] : false;
              if (node.data.isOnline === newOnline) return node;
              return { ...node, data: { ...node.data, isOnline: newOnline } };
            } else {
              const matchServiceAi = nds.find(
                (n) => n.type === "serviceAi" && n.data?.ipAddress === trackNumber
              );
              const newOnline = !matchServiceAi?.data?.ipAddress ? null
                : matchServiceAi.id in health ? health[matchServiceAi.id] : false;
              if (node.data.isOnline === newOnline) return node;
              return { ...node, data: { ...node.data, isOnline: newOnline } };
            }
          }
          return node;
        })
      );
    } catch {}
  };

  return () => {
    es.close();
    healthSseRef.current = null;
  };
}, [isRunMode, currentFilename]);

 const zonesJsonPreview = `{
  "canvas_w": 800,
  "canvas_h": 450,
  "zones": [
${(tempData.zonePolygons || [])
  .filter((zp: ZonePolygon) => zp.points.length > 0)
  .map((zp: ZonePolygon) => {
    const xValues = zp.points.map((p: {x:number,y:number}) => p.x);
    const yValues = zp.points.map((p: {x:number,y:number}) => p.y);
    return `    ${JSON.stringify({
      name:   zp.name,
      points: zp.points,
      color:  zp.color || ZONE_COLOR_PALETTE[0],
      x_min:  Math.min(...xValues),
      y_min:  Math.min(...yValues),
      x_max:  Math.max(...xValues),
      y_max:  Math.max(...yValues),
    })}`;
  })
  .join(",\n")}
  ]
}`;
const [mqttDetections, setMqttDetections] = useState<any[]>([]);
const [sseTarget, setSseTarget] = useState<{ aiIp: string; cameraName: string } | null>(null);

useEffect(() => {
  if (!isStreaming || !sseTarget) return;
  setMqttDetections([]); // clear เมื่อ start ใหม่

  const { aiIp, cameraName } = sseTarget;
  const url = `http://${aiIp}:8000/mqtt/stream/${cameraName}`;
  const es = new EventSource(url);

  es.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.event === "connected") return;
      // เก็บแค่ 50 รายการล่าสุด
      setMqttDetections((prev) => [...prev, data].slice(-50));
    } catch (e) {
      console.warn("[SSE] parse error", e);
    }
  };

  es.onerror = () => es.close();
  return () => { es.close(); };
}, [isStreaming, sseTarget]);

const logBoxRef = useRef<HTMLDivElement>(null);

useEffect(() => {
  if (logBoxRef.current) {
    logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight;
  }
}, [mqttDetections]);

  const textFieldStyle = {
    "& .MuiOutlinedInput-root": {
      bgcolor: isDark ? "rgba(255, 255, 255, 0.05)" : "background.paper",
      "& fieldset": { borderColor: isDark ? "rgba(255, 255, 255, 0.2)" : "rgba(0, 0, 0, 0.23)" },
      "&:hover fieldset": { borderColor: "primary.main" },
    },
    "& .MuiInputLabel-root": { color: "text.secondary" },
    "& .MuiInputBase-input": { color: "text.primary" },
    "& .MuiFormHelperText-root": { color: "text.secondary", opacity: 0.8 },
  };

  const [search, setSearch] = useState("");

  const filteredItems = nodeItems.filter((item) =>
    item.label.toLowerCase().includes(search.toLowerCase())
  );


if (view === "images") {
  return (
    <ImagesGalleryPage
      projectFilename={imagesProjectFilename}
      onBack={handleBackFromImages}
    />
  );
}

if (view === "models") {
  return (
    <ModelStorePage
      projectFilter={modelsProjectFilename.replace(/\.json$/i, "")}
      onBack={handleBackFromModels}
    />
  );
}

if (view === "list") {
  return (
    <>
      <DiagramListView
        onOpen={handleOpenFile}
        onNew={handleNewDiagram}
        onDelete={handleDeleteFile}
        allowedNames={projectKey ? linkedDiagramNames : null}
        onViewImages={(filename) => {
          setImagesProjectFilename(filename);
          setView("images");
          onViewChange?.(true);
        }}
        onViewModels={(filename) => {
          setModelsProjectFilename(filename);
          setView("models");
          // Unlike the diagram editor/image gallery, the Model Registry is a
          // normal padded content page — don't trigger the parent's fullscreen
          // "isEditor" mode (that's what was stripping the page's outer padding).
          onViewChange?.(false);
        }}
        isSuperadmin={isSuperadmin}
        availableProcesses={availableProcesses}
        onMoveDept={async (filename, newProcess) => {
          try {
            const res = await fetch("/api/scada-files", {
              method: "POST",
              headers: { "Content-Type": "application/json", ...getAuthHeaders() },
              body: JSON.stringify({ filename, process: newProcess }),
            });
            if (!res.ok) {
              const err = await res.json().catch(() => ({}));
              throw new Error(err.error || "Move failed");
            }
            showSnackbar(`Moved "${filename.replace(".json", "").replace(/_/g, " ")}" to ${newProcess}`, "success");
          } catch (e: any) {
            showSnackbar(e?.message || "Failed to move department", "error");
          }
        }}
      />
      <Dialog
        open={newDiagramPickerOpen}
        onClose={() => setNewDiagramPickerOpen(false)}
        maxWidth="sm"
        fullWidth
        PaperProps={{ sx: { borderRadius: "12px", border: "1px solid", borderColor: "divider", backgroundImage: "none" } }}
      >
        <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3 }}>
          <Typography component="div" variant="h6" fontWeight={800} sx={{ fontSize: "1.15rem" }}>
            Select Project
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            Choose which AI project this new diagram belongs to.
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ px: 3, "& .MuiOutlinedInput-root": { borderRadius: "8px" } }}>
          <Grid container spacing={2.5} sx={{ mt: 0.5 }}>
            <Grid size={12}>
              {pickerLoading ? (
                <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
                  <CircularProgress size={24} />
                </Box>
              ) : pickerProjects.length === 0 ? (
                <Typography variant="body2" color="text.secondary">No projects found.</Typography>
              ) : (
                <TextField
                  select
                  label="Project"
                  size="small"
                  fullWidth
                  required
                  value={pickerSelectedKey}
                  onChange={(e) => setPickerSelectedKey(e.target.value)}
                  SelectProps={{
                    renderValue: (val: unknown) => {
                      const p = pickerProjects.find((pp) => pp.project_key === val);
                      return (
                        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                          <FolderIcon fontSize="small" sx={{ color: "#0073EA" }} />
                          {p?.name || ""}
                        </Box>
                      );
                    },
                    MenuProps: { PaperProps: { sx: { maxHeight: 360 } } },
                  }}
                >
                  {pickerProjects.map((p) => (
                    <MenuItem key={p.project_key} value={p.project_key} sx={{ alignItems: "flex-start", py: 1 }}>
                      <ListItemIcon sx={{ minWidth: 34, mt: 0.25 }}>
                        <FolderIcon fontSize="small" sx={{ color: "#0073EA" }} />
                      </ListItemIcon>
                      <ListItemText
                        primary={p.name}
                        secondary={p.description?.trim() || "No description"}
                        primaryTypographyProps={{ sx: { fontWeight: 600, fontSize: "0.85rem" } }}
                        secondaryTypographyProps={{
                          sx: {
                            fontSize: "0.74rem",
                            whiteSpace: "normal",
                            display: "-webkit-box",
                            WebkitLineClamp: 1,
                            WebkitBoxOrient: "vertical",
                            overflow: "hidden",
                          },
                        }}
                      />
                    </MenuItem>
                  ))}
                </TextField>
              )}
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, pt: 2, gap: 0 }}>
          <Button onClick={() => setNewDiagramPickerOpen(false)} color="error" size="small" sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 600 }}>
            Cancel
          </Button>
          <Button
            onClick={confirmNewDiagramProject}
            variant="contained"
            disableElevation
            size="small"
            disabled={!pickerSelectedKey}
            sx={{ minWidth: 100, borderRadius: "8px", textTransform: "none", fontWeight: 700, bgcolor: "#0073EA", "&:hover": { bgcolor: "#005bb8" } }}
          >
            Continue
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

  return withDarkTheme(
    <Box sx={{ width: "100%", height: "100vh", display: "flex", bgcolor: "#121212" }}>
      {loadingApply && (<Loader/>)}
        <Box ref={reactFlowWrapper} sx={{ width: "100%", height: "100%", position: "relative" }}>
        {/* ── Edit Mode ReactFlow ── */}
        <Box sx={{ width: "100%", height: "100%", visibility: isRunMode ? "hidden" : "visible" }}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            nodeTypes={nodeTypes}
            onInit={setReactFlowInstance}
            onDrop={onDrop}
            onNodeContextMenu={onNodeContextMenu}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "move"; }}
            fitView
            edgesFocusable={true}
            deleteKeyCode={null}
            panOnDrag={true}
            selectionOnDrag={true}
            selectionMode={"touch" as any}
            selectionKeyCode="Shift"
            multiSelectionKeyCode="Control"
            proOptions={{ hideAttribution: true }}
            onEdgeClick={onEdgeClick}
            onPaneClick={() => setSelectedEdgeId(null)}
            onEdgeContextMenu={(event, edge) => {
              event.preventDefault();
              if (selectedEdgeId === edge.id) setSelectedEdgeId(null);
              setEdges((eds) => eds.filter((e) => e.id !== edge.id));
            }}
          >
            <Background color={"#333"} variant={"lines" as any} gap={25} size={1} />

            {/* ── Edge style toolbar — โผล่เมื่อคลิกเลือกเส้นเชื่อม ── */}
            <EditorToolbar
              isRunMode={isRunMode}
              onBack={handleBackToList}
              onExport={exportToJson}
              onImport={importFromJson}
              onApply={() => { if (currentFilename) { openApplyDialog(); } else { setProjectDialogOpen(true); } }}
              onClear={async () => { if (await showConfirm("Clear all nodes?")) { setNodes([]); setEdges([]); } }}
              onToggleRunMode={() => setIsRunMode(!isRunMode)}
              drawerOpen={drawerOpen}
              onToggleDrawer={() => setDrawerOpen(!drawerOpen)}
            >
              {selectedEdge && (
                <EdgeStyleToolbar
                  selectedEdge={selectedEdge}
                  selectedEdgeDirection={selectedEdgeDirection}
                  selectedEdgeDash={selectedEdgeDash}
                  selectedEdgeColor={selectedEdgeColor}
                  selectedEdgeWidth={selectedEdgeWidth}
                  selectedEdgeArrowSize={selectedEdgeArrowSize}
                  onSetType={setSelectedEdgeType}
                  onSetDirection={setSelectedEdgeDirection}
                  onSetDash={setSelectedEdgeDash}
                  onSetColor={setSelectedEdgeColor}
                  onSetWidth={setSelectedEdgeWidth}
                  onSetArrowSize={setSelectedEdgeArrowSize}
                  onDelete={() => { setEdges((eds) => eds.filter((e) => e.id !== selectedEdgeId)); setSelectedEdgeId(null); }}
                />
              )}
              {!selectedEdge && selectedLineNode && (
                <LineStyleToolbar
                  selectedLineNode={selectedLineNode}
                  selectedLineDash={selectedLineDash}
                  selectedLineColor={selectedLineColor}
                  selectedLineThickness={selectedLineThickness}
                  selectedLineDirection={selectedLineDirection}
                  selectedLineArrowSize={selectedLineArrowSize}
                  selectedLineCapStyle={selectedLineCapStyle}
                  onSetDash={setSelectedLineDash}
                  onSetColor={setSelectedLineColor}
                  onSetThickness={setSelectedLineThickness}
                  onSetDirection={setSelectedLineDirection}
                  onSetArrowSize={setSelectedLineArrowSize}
                  onSetCapStyle={setSelectedLineCapStyle}
                  onDelete={() => {
                    setNodes((nds) => nds.filter((n) => n.id !== selectedLineNode.id));
                    setEdges((eds) => eds.filter((e) => e.source !== selectedLineNode.id && e.target !== selectedLineNode.id));
                  }}
                />
              )}
            </EditorToolbar>
          </ReactFlow>
        </Box>

        {/* ── Run Mode Overlay — View Mode ทับอยู่บน Edit Mode ── */}
{isRunMode && (
  <Box sx={{ position: "absolute", inset: 0, zIndex: 10 }}>
    {/* ── View Mode เหมือนหน้า page.tsx ทุกอย่าง ── */}
    <ReactFlow
      nodes={nodes.map((n) => ({ ...n, draggable: false, selected: false }))}
      edges={edges}
      nodeTypes={nodeTypes}
      fitView
      fitViewOptions={{ padding: 0.2 }}
      minZoom={0.01}
      maxZoom={1.5}
      colorMode={theme.palette.mode}
      defaultEdgeOptions={{
        type: "step",
        animated: false,
        style: { stroke: "#fbc02d", strokeWidth: 2 },
      }}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable
      panOnDrag
      zoomOnScroll
      nodesFocusable={false}
      proOptions={{ hideAttribution: true }}
    />

    {/* ── Toolbar ลอยทับอยู่บน View ── */}
    <Box sx={{ position: "absolute", top: 10, left: 10, zIndex: 20 }}>
      <Paper
        elevation={3}
        sx={{
          p: "8px 14px",
          display: "flex",
          alignItems: "center",
          bgcolor: "#000",
          backdropFilter: "blur(8px)",
          border: "1px solid #4caf50",
          borderRadius: 2,
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center">
          <Button
            variant="outlined"
            size="small"
            startIcon={<ArrowBack sx={{ fontSize: 16 }} />}
            onClick={handleBackToList}
            sx={{ color: "#aaa", borderColor: "#444", fontSize: "0.75rem", minWidth: "80px", "&:hover": { borderColor: "#888", color: "#fff" } }}
          >
            Back
          </Button>
          <Divider orientation="vertical" flexItem sx={{ bgcolor: "#555", mx: 0.5, height: "28px" }} />

          {/* ป้าย RUNNING */}
          <Box sx={{
            display: "flex", alignItems: "center", gap: 0.7,
            px: 1, py: 0.3, borderRadius: 1,
            bgcolor: "rgba(76,175,80,0.12)", border: "1px solid #4caf50",
          }}>
            <Box sx={{
              width: 7, height: 7, borderRadius: "50%", bgcolor: "#4caf50",
              animation: "liveDot 1.2s ease-in-out infinite",
              "@keyframes liveDot": {
                "0%, 100%": { opacity: 1 },
                "50%": { opacity: 0.2 },
              },
            }} />
            <Typography sx={{ fontSize: "11px", fontWeight: 700, color: "#4caf50", letterSpacing: 1 }}>
              RUNNING
            </Typography>
          </Box>

          <Divider orientation="vertical" flexItem sx={{ bgcolor: "#555", mx: 0.5, height: "28px" }} />

          <Button
            variant="contained"
            size="small"
            startIcon={<Stop sx={{ fontSize: 18 }} />}
            onClick={() => setIsRunMode(false)}
            sx={{
              bgcolor: "#c62828", fontSize: "0.75rem", minWidth: "80px", fontWeight: "bold",
              animation: "runPulse 2s ease-in-out infinite",
              "@keyframes runPulse": {
                "0%, 100%": { boxShadow: "0 0 0 0 rgba(198,40,40,0.4)" },
                "50%": { boxShadow: "0 0 0 6px rgba(198,40,40,0)" },
              },
              "&:hover": { bgcolor: "#b71c1c" },
            }}
          >
            Stop
          </Button>
        </Stack>
      </Paper>
    </Box>
  </Box>
)}
      </Box>

  {/* Floating Drawer - ลอยทับ */}
  {drawerOpen && (
    <Box
      sx={{
        position: "absolute",
        top: 55,           // ใต้ toolbar
        right: 15,
        width: 240,
        maxHeight: "calc(100vh - 80px)",
        bgcolor: "rgba(20, 20, 20, 0.92)",
        backdropFilter: "blur(12px)",
        border: "1px solid rgba(255,255,255,0.1)",
        borderRadius: "10px",
        boxShadow: "0 8px 32px rgba(0,0,0,0.5)",
        overflowY: "auto",
        zIndex: 1000,
        p: 1.5,
        // Slide down animation
        animation: "slideDown 0.25s ease",
        "@keyframes slideDown": {
          from: { opacity: 0, transform: "translateY(-12px)" },
          to:   { opacity: 1, transform: "translateY(0)" },
        },
      }}
    >
      {/* Header */}
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 0.5, mb: 1.5 }}>
        <Typography sx={{ fontSize: "11px", fontWeight: 700, color: "#888", letterSpacing: "0.1em", textTransform: "uppercase" }}>
          Edge Components
        </Typography>
        <IconButton size="small" onClick={() => setDrawerOpen(false)} sx={{ color: "#666", width: 22, height: 22, "&:hover": { color: "#fff" } }}>
          <ChevronRight sx={{ fontSize: 16 }} />
        </IconButton>
      </Stack>
      <TextField
        size="small"
        placeholder="Search edge..."
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        fullWidth
        sx={{
          mb: 1.5,
          "& .MuiInputBase-root": {
            fontSize: "12px",
            bgcolor: "rgba(255,255,255,0.05)",
            borderRadius: "6px",
          },
          "& input::placeholder": { color: "#777" },
        }}
      />
      {/* Node List */}
      {filteredItems.map((item) => (
        <Tooltip key={(item as any).variant ? `${item.type}-${(item as any).variant}` : item.type} title="" placement="left">
          <Box
            draggable
            onDragStart={(e) => onDragStart(e, (item as any).variant ? `${item.type}:${(item as any).variant}` : item.type)}
            sx={{
              cursor: "grab",
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              px: 1.5,
              py: 0.9,
              mb: 0.4,
              borderRadius: "5px",
              border: "1px solid rgba(255,255,255,0.15)",
              transition: "all 0.15s ease",
              "&:hover": {
                transform: "translateX(-2px)",
              },
              "&:active": { cursor: "grabbing", transform: "scale(0.97)" },
            }}
          >
            <Box sx={{
              width: 45, height: 45,
              borderRadius: "8px",
              display: "flex", alignItems: "center", justifyContent: "center",
              flexShrink: 0,
              "& svg, & *": { fontSize: "30px !important", color: `${item.color} !important` },
            }}>
              {item.icon}
            </Box>
            <Typography sx={{ fontSize: "12.5px", color: "#ccc", fontWeight: 500 }}>
              {item.label}
            </Typography>
          </Box>
        </Tooltip>
      ))}
    </Box>
  )}

      <Menu open={!!menuAnchor} onClose={handleMenuClose} anchorReference="anchorPosition" anchorPosition={menuAnchor ? { top: menuAnchor.y, left: menuAnchor.x } : undefined}
        PaperProps={{ sx: { minWidth: 180, bgcolor: "background.paper", backgroundImage: "none", border: "1px solid", borderColor: (theme) => theme.palette.mode === "dark" ? "divider" : "grey.200", boxShadow: (theme) => theme.shadows[theme.palette.mode === "dark" ? 10 : 3] } }}>
        <MenuItem onClick={openConfig}><Settings fontSize="small" sx={{ mr: 1 }} /> Config Object</MenuItem>
        <Divider sx={{ opacity: 0.6 }} />
        <MenuItem onClick={deleteNode} sx={{ color: "error.main" }}><Delete fontSize="small" sx={{ mr: 1 }} /> Delete Object</MenuItem>
      </Menu>

      <Dialog open={!!configNode} onClose={(_, reason) => {
          // Clicking outside shouldn't lose in-progress edits — only Cancel/Save
          // (or the dialog's own close action) should close this.
          if (reason === "backdropClick") return;
          setConfigNode(null);setIsStreaming(false);setLiveStreamUrl(null);
        }} maxWidth={configNode?.type === "gstream" || configNode?.type === "valve-twoway" || configNode?.type === "valve-gate" || configNode?.type === "serviceAi" ? "lg" : "sm"} fullWidth
        PaperProps={{ sx: { bgcolor: "background.paper", backgroundImage: "none", border: "1px solid", borderColor: "divider", borderRadius: 2, boxShadow: (theme) => theme.palette.mode === "dark" ? 24 : 3 } }}>
        {configNode && (
          <DialogTitle sx={{ borderBottom: "1px solid", borderColor: "divider", py: 1.5, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1.5 }}>
            {(() => {
              // shapeNode has 6 palette entries sharing this one type (Rectangle/
              // Circle/etc.) — match by the node's actual shapeVariant too, else
              // .find() would always land on whichever is listed first.
              const nodeMeta = nodeItems.find((n) => n.type === configNode.type &&
                (n.type !== "shapeNode" || (n as any).variant === (configNode.data?.shapeVariant || "rect")));
              const instanceName =
                (configNode.data?.modelName as string) ||
                (configNode.data?.cameraName as string) ||
                (configNode.data?.label as string) ||
                (configNode.data?.dbName as string) ||
                (configNode.data?.brokerName as string) ||
                (configNode.data?.machineName as string) ||
                (configNode.data?.rackName as string) ||
                (configNode.data?.text as string) ||
                "";
              return (
                <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, minWidth: 0 }}>
                  <Box sx={{ color: nodeMeta?.color || "text.secondary", display: "flex", fontSize: 20 }}>
                    {nodeMeta?.icon}
                  </Box>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 700, fontSize: "1rem", lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {instanceName || nodeMeta?.label || configNode.type}
                    </Typography>
                    <Typography sx={{ color: "text.secondary", fontSize: "0.72rem" }}>
                      {nodeMeta?.label || configNode.type}
                    </Typography>
                  </Box>
                </Box>
              );
            })()}
            {configNode.type === "gstream" && (() => {
              const aiNode = getConnectedServiceAiNode(configNode);
              if (!aiNode) return null;
              const modelName = (aiNode.data?.modelName as string) || "Model undefined";
              const modelFile = (aiNode.data?.modelFile as string) || "";
              const aiIp = (aiNode.data?.ipAddress as string) || "";
              return (
                <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, flexShrink: 0 }}>
                  <Memory sx={{ fontSize: 22, color: modelName === "Model undefined" ? "#ccc" : "#4caf50" }} />
                  <Box sx={{ textAlign: "right", minWidth: 0 }}>
                    <Typography sx={{
                      fontSize: "0.78rem", fontWeight: 700, whiteSpace: "nowrap",
                      overflow: "hidden", textOverflow: "ellipsis", maxWidth: 220,
                    }}>
                      {modelName + ' ' + modelFile}
                    </Typography>
                    {aiIp && (
                      <Typography sx={{ color: "text.secondary", fontSize: "0.7rem" }}>
                        Connected service {aiIp}
                      </Typography>
                    )}
                  </Box>
                </Box>
              );
            })()}
          </DialogTitle>
        )}
        <DialogContent sx={{ pt: 2, pb: 2 }}>
          {configNode?.type === "gstream" && (
            <>
            <Grid container spacing={3} mt={0}>
              <Grid
                size={{
                  xs: 12,
                  md: 4
                }}>
                <Stack spacing={2}>
                  <TextField fullWidth size="small" label="Camera Name" sx={textFieldStyle} value={tempData.cameraName || ""} onChange={(e) => setTempData({ ...tempData, cameraName: e.target.value })} />
                  <TextField fullWidth size="small" label="IP Address" sx={textFieldStyle} value={tempData.ip || ""} onChange={(e) => setTempData({ ...tempData, ip: e.target.value })} />
                  <TextField fullWidth size="small" label="RTSP URL" sx={textFieldStyle} value={tempData.rtspUrl || ""} onChange={(e) => setTempData({ ...tempData, rtspUrl: e.target.value })} />
                  <Button variant="contained" fullWidth startIcon={isTesting ? <CircularProgress size={20} color="inherit" /> : <PlayArrow />} onClick={testConnection} disabled={isTesting}>
                    {isTesting ? "Connecting..." : "Test Connection"}
                  </Button>
                  <Divider sx={{ bgcolor: "#444" }} />
                  <TextField fullWidth size="small" label="Location" sx={textFieldStyle} value={tempData.location || ""} onChange={(e) => setTempData({ ...tempData, location: e.target.value })} />
                  <TextField fullWidth size="small" label="Manufacturer" sx={textFieldStyle} value={tempData.manufacturer || ""} onChange={(e) => setTempData({ ...tempData, manufacturer: e.target.value })} />
                  <TextField fullWidth size="small" label="Jetson IP" placeholder="172.22.2.101" helperText="Enter the Jetson IP address (optional)." sx={textFieldStyle} value={tempData.jetson_ip || ""} onChange={(e) => setTempData({ ...tempData, jetson_ip: e.target.value })} />
                  <TextField
                    select fullWidth size="small"
                    label="Model"
                    sx={textFieldStyle}
                    value={tempData.model_id || ""}
                    onChange={(e) => setTempData({ ...tempData, model_id: e.target.value })}
                    SelectProps={{ native: true }}
                    disabled={deviceModelsLoading || deviceModels.length === 0}
                    helperText={
                      !getConnectedServiceAiIp()
                        ? "Connect this camera to an AI Service node to pick a model."
                        : deviceModelsLoading
                        ? "Loading models…"
                        : deviceModels.length === 0
                        ? "No models on the connected device yet — upload one on the AI Service node."
                        : "Which uploaded model this camera's detections use — leave blank for the newest ready model."
                    }
                  >
                    <option value="">-- Newest ready model --</option>
                    {deviceModels.filter((m) => m.status === "ready").map((m) => (
                      <option key={m.id} value={m.id}>{m.label || m.filename}</option>
                    ))}
                  </TextField>
                  <Box sx={{ mt: 2 }}>
                    <Typography variant="subtitle2" gutterBottom>Zones Management</Typography>
                    
                    <Button 
                      variant="outlined" 
                      size="small" 
                      startIcon={<Add />} 
                      onClick={() => {
                        const zoneIndex = tempData.zonePolygons?.length || 0;
                        const newZoneName = `Zone${zoneIndex + 1}`;
                        const newZonePolygon: ZonePolygon = {
                          name: newZoneName,
                          points: [],
                          color: ZONE_COLOR_PALETTE[zoneIndex % ZONE_COLOR_PALETTE.length],
                        };
                        
                        setTempData({ 
                          ...tempData, 
                          zonePolygons: [...(tempData.zonePolygons || []), newZonePolygon] 
                        });
                      }}
                      sx={{ mb: 2 }}
                    >
                      Add New Zone
                    </Button>

                    <Stack spacing={1}>
                      {tempData.zonePolygons?.map((zp: ZonePolygon, index: number) => (
                        <Stack key={index} direction="row" spacing={1} alignItems="center">
                          <Box sx={{
                            width: 14, height: 14, borderRadius: "3px", flexShrink: 0,
                            bgcolor: zp.color || ZONE_COLOR_PALETTE[index % ZONE_COLOR_PALETTE.length],
                            border: "1px solid rgba(255,255,255,0.3)",
                          }} />
                          <TextField
                            label={`Zone ${index + 1}`}
                            size="small"
                            value={zp.name}
                            onChange={(e) => {
                              const updated = [...(tempData.zonePolygons || [])];
                              updated[index] = { ...updated[index], name: e.target.value };
                              setTempData({ ...tempData, zonePolygons: updated });
                            }}
                            sx={{
                              flex: 1,
                              "& .MuiInputBase-input": {
                                fontSize: "12px",
                                padding: "7px 8px"
                              },
                              "& .MuiInputLabel-root": {
                                fontSize: "12px"
                              }
                            }}
                          />
                          <Button
                            size="small"
                            variant={currentZoneName === zp.name ? "contained" : "outlined"}
                            onClick={() => {
                              setCurrentZoneName(zp.name);
                              setDrawMode("Zone");
                            }}
                            sx={{ width: "80px", flexShrink: 0 }}
                          >
                            {currentZoneName === zp.name ? "Drawing" : "Draw"}
                          </Button>
                          <IconButton 
                            size="small" 
                            color="error" 
                            onClick={() => {
                              if (currentZoneName === zp.name) setCurrentZoneName(null);
                              setTempData({ 
                                ...tempData, 
                                zonePolygons: tempData.zonePolygons.filter((_: any, i: number) => i !== index) 
                              });
                            }}
                          >
                            <Delete />
                          </IconButton>
                        </Stack>
                      ))}
                    </Stack>
                  </Box>
                </Stack>
              </Grid>
              <Grid
                size={{
                  xs: 12,
                  md: 8
                }}>
                <Paper sx={{ width: "100%", height: 450, bgcolor: "#000", position: "relative", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center", border: "1px solid #444" }}>
                  {/* (isStreaming && liveStreamUrl) is its own OR branch here — Run
                      builds its own stream URL independent of the raw-RTSP
                      "Test Connection" probe below, so it must not be gated behind
                      isConnected/streamImageUrl. Previously the whole area (incl.
                      the live stream <img> in the nested ternary right below)
                      required isConnected===true first, so if that unrelated probe
                      never succeeded, clicking Run set state correctly but nothing
                      ever rendered — a silent black screen with no error. */}
                  {(isStreaming && liveStreamUrl) || (isConnected && streamImageUrl) ? (
                    <Box sx={{ position: "relative", width: "100%", height: "100%" }}>
                        {isStreaming && liveStreamUrl ? (
                          liveStreamUrl.includes("/api/rtsp-proxy") ? (
                            <RefreshingImage url={tempData.rtspUrl} />
                          ) : (
                            <img src={liveStreamUrl}
                              onError={() => {
                                setIsStreaming(false);
                                setLiveStreamUrl(null);
                                setSseTarget(null);
                                showSnackbar("Stream connection failed — check jetson_ip / camera name match the device.", "error");
                              }}
                              style={{ width: "100%", height: "100%", objectFit: "fill" }} />
                          )
                        ) : (
                          <img src={streamImageUrl!} 
                            style={{ width: "100%", height: "100%", objectFit: "fill" }} />
                        )}
                      <canvas ref={canvasRef} width={800} height={450} onClick={handleCanvasClick} style={{ position: "absolute", top: 0, left: 0, cursor: "crosshair", width: "100%", height: "100%" }} onContextMenu={handleCanvasContextMenu} />
                      <svg
                        viewBox="0 0 800 450"
                        preserveAspectRatio="none"
                        style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", pointerEvents: "none" }}
                      >
                        {/* ROI Polygon */}
                        {tempData.roi?.length > 0 && (
                          <>
                            <polygon 
                              points={tempData.roi.map((p: any) => `${p.x},${p.y}`).join(" ")} 
                              fill="rgba(76, 175, 80, 0.2)" 
                              stroke="#4caf50" 
                              strokeWidth="3" 
                            />
                            {tempData.roi.map((p: any, i: number) => (
                              <circle key={`roi-${i}`} cx={p.x} cy={p.y} r="4" fill="#4caf50" />
                            ))}
                          </>
                        )}
                        
                        {/* Zone Polygons */}
                        {tempData.zonePolygons?.map((zp: ZonePolygon, zoneIdx: number) => {
                          const isDrawing = currentZoneName === zp.name;
                          const zoneColor = isDrawing ? "#ffc107" : (zp.color || ZONE_COLOR_PALETTE[zoneIdx % ZONE_COLOR_PALETTE.length]);
                          return zp.points.length > 0 && (
                            <g key={`zone-${zoneIdx}`}>
                              <polygon
                                points={zp.points.map((p: any) => `${p.x},${p.y}`).join(" ")}
                                fill={hexToRgba(zoneColor, isDrawing ? 0.25 : 0.2)}
                                stroke={zoneColor}
                                strokeWidth="3"
                              />
                              {zp.points.map((p: any, i: number) => (
                                <circle
                                  key={`zone-${zoneIdx}-pt-${i}`}
                                  cx={p.x}
                                  cy={p.y}
                                  r="4"
                                  fill={zoneColor}
                                />
                              ))}
                              {/* Zone Label */}
                              {zp.points.length > 0 && (
                                <text
                                  x={zp.points[0].x}
                                  y={zp.points[0].y - 10}
                                  fill={zoneColor}
                                  fontSize="12"
                                  fontWeight="bold"
                                  style={{ textShadow: "0 0 3px #000" }}
                                >
                                  {zp.name}
                                </text>
                              )}
                            </g>
                          );
                        })}
                      </svg>
                      <Panel position="top-right" style={{ margin: 6 }}>
                        <Stack 
                          direction="row" 
                          spacing={0.5} 
                          alignItems="center"
                          sx={{
                            bgcolor: "rgba(20,20,20,0.85)",
                            border: "1px solid #333",
                            borderRadius: "8px",
                            px: 1,
                            py: 0.5,
                            backdropFilter: "blur(4px)",
                          }}
                        >
                          {/* STREAM Section */}
                          <Button
                            size="small"
                            variant="contained"
                            startIcon={isStreaming ? <Stop sx={{ fontSize: 14 }} /> : <PlayArrow sx={{ fontSize: 14 }} />}
                            onClick={async () => {
                              if (isStreaming) {
                                setIsStreaming(false);
                                setLiveStreamUrl(null);
                                setSseTarget(null);
                                return;
                              }

                              if (!tempData.rtspUrl) {
                                return showSnackbar("กรุณากรอก RTSP URL", "warning");
                              }

                              const connectedAiIp = getConnectedServiceAiIp();

                              if (connectedAiIp) {
                                // มี AI Service → ลอง Jetson mode ก่อน
                                const jetsonIp = tempData.jetson_ip?.trim();
                                const cameraName = tempData.cameraName?.trim();

                                if (jetsonIp && cameraName) {
                                  // Jetson mode
                                  const cameraUrl = `http://${jetsonIp}:8000/stream/${cameraName}`;
                                  const url = `http://${connectedAiIp}:8000/rtsp/live?url=${encodeURIComponent(cameraUrl)}`;
                                  setSseTarget({ aiIp: connectedAiIp, cameraName });
                                  setLiveStreamUrl(url);
                                  setIsStreaming(true);
                                  return;
                                }
                              }

                              // fallback → proxy (RefreshingImage mode)
                              setLiveStreamUrl(`/api/rtsp-proxy?url=${encodeURIComponent(tempData.rtspUrl)}`);
                              setIsStreaming(true);
                            }}
                            sx={{
                              bgcolor: isStreaming ? "#f44336" : "#388e3c",
                              fontSize: "0.72rem",
                              minWidth: "76px",
                              height: "28px",
                              fontWeight: "bold",
                              px: 1,
                              "&:hover": { bgcolor: isStreaming ? "#d32f2f" : "#2e7d32" }
                            }}
                          >
                            {isStreaming ? "Stop" : "Run"}
                          </Button>

                          <Divider orientation="vertical" flexItem sx={{ bgcolor: "#444", mx: 0.75, height: "20px", alignSelf: "center" }} />

                          {/* ROI Section */}
                          <Button
                            size="small"
                            variant={drawMode === "ROI" ? "contained" : "outlined"}
                            startIcon={<Draw sx={{ fontSize: 14 }} />}
                            onClick={() => { setDrawMode("ROI"); setCurrentZoneName(null); }}
                            sx={{
                              bgcolor: drawMode === "ROI" ? "#4caf50" : "transparent",
                              color: drawMode === "ROI" ? "#fff" : "#4caf50",
                              borderColor: "#4caf50",
                              fontSize: "0.72rem",
                              minWidth: "86px",
                              height: "28px",
                              px: 1,
                              "&:hover": { bgcolor: drawMode === "ROI" ? "#388e3c" : "rgba(76,175,80,0.08)" }
                            }}
                          >
                            Draw ROI
                          </Button>
                          <IconButton
                            size="small"
                            onClick={() => setTempData({ ...tempData, roi: [] })}
                            title="Clear ROI"
                            sx={{
                              color: "#f44336",
                              border: "1px solid #f44336",
                              borderRadius: "6px",
                              width: "28px",
                              height: "28px",
                              "&:hover": { bgcolor: "rgba(244,67,54,0.08)" }
                            }}
                          >
                            <DeleteSweep sx={{ fontSize: 16 }} />
                          </IconButton>
                        </Stack>
                        
                      </Panel>
                    </Box>
                  ) : (
                    <Box sx={{ textAlign: "center" }}>
                      {isTesting ? <CircularProgress sx={{ mb: 2 }} /> : null}
                      <Typography sx={{ color: "#555" }}>{isTesting ? "Attempting to connect..." : "Click Test Connection to open the drawing ROI and Zone"}</Typography>
                    </Box>
                  )}
                </Paper>
                <Typography variant="caption" sx={{ color: "orange", mt: 1, display: "block" }}>
                  * Click inside the image to draw polygons. Right-click to undo last point.
                  {"  "}
                  <Typography
                    component="span"
                    variant="caption"
                    onClick={() => setShowRoiJson(!showRoiJson)}
                    sx={{
                      color: "primary.main",
                      cursor: "pointer",
                      textDecoration: "underline",
                      "&:hover": { color: "primary.light" }
                    }}
                  >
                    {showRoiJson ? "Hide" : "Show"} ROI JSON
                  </Typography>
                  {"  "}
                  <Typography
                    component="span"
                    variant="caption"
                    onClick={() => setShowZonesJson(!showZonesJson)}
                    sx={{
                      color: "primary.main",
                      cursor: "pointer",
                      textDecoration: "underline",
                      "&:hover": { color: "primary.light" }
                    }}
                  >
                    {showZonesJson ? "Hide" : "Show"} Zones JSON
                  </Typography>
                </Typography>
                {/* ROI JSON Display */}
                <Box sx={{ mt: 2 }}>

  
  {showRoiJson && (
    <pre style={{
      fontSize: "11px",
      // native style prop, not sx — can't resolve theme-token strings, and
      // theme.palette.* here would be the ambient (possibly light) theme for
      // the same reason isDark above is hardcoded, so read the forced-dark
      // theme's palette directly instead.
      color: scadaDarkTheme.palette.text.primary,
      margin: 0,
      whiteSpace: "pre-wrap",
      overflowX: "auto",
      backgroundColor: scadaDarkTheme.palette.action.hover,
      padding: '8px',
      borderRadius: '4px',
      maxHeight: '150px',
      overflowY: 'auto'
    }}>
{`{
    "roi": [
${tempData.roi?.map((p: any) => 
  `        ${JSON.stringify({ x: p.x, y: p.y })}`
).join(',\n') || ''}
    ]
}`}
    </pre>
  )}
</Box>

                {/* Zones JSON Display */}
                <Box sx={{ mt: 2 }}>

  
  {showZonesJson && (
    <pre style={{
      fontSize: "11px",
      // native style prop, not sx — can't resolve theme-token strings, and
      // theme.palette.* here would be the ambient (possibly light) theme for
      // the same reason isDark above is hardcoded, so read the forced-dark
      // theme's palette directly instead.
      color: scadaDarkTheme.palette.text.primary,
      margin: 0,
      whiteSpace: "pre-wrap",
      overflowX: "auto",
      backgroundColor: scadaDarkTheme.palette.action.hover,
      padding: '8px',
      borderRadius: '4px',
      maxHeight: '150px',
      overflowY: 'auto'
    }}>
{zonesJsonPreview}
    </pre>
  )}
</Box>
        </Grid>
        
            </Grid>
           
  <Box ref={logBoxRef} sx={{ mt: 1, height: 200, overflowY: "auto", border: "1px solid #222", borderRadius: 1, p: 1 }}>
    {mqttDetections.length === 0 ? (
      <Typography sx={{ fontSize: "14px"}} color="#34DE31">
        Debug detections...
      </Typography>
    ) : (
      mqttDetections.map((item, idx) => (
        <Typography key={idx} sx={{
          fontSize: "11px",
          color: theme.palette.mode === "dark" ? "#34DE31" : "#34DE31",
          fontFamily: "monospace",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
          lineHeight: 1.6,
        }}>
          {JSON.stringify(item.detections)}
        </Typography>
      ))
    )}
  </Box>

      
            </>
          )}

          {configNode?.type === "textNode" && (
            <TextNodeConfigPanel tempData={tempData} setTempData={setTempData} textFieldStyle={textFieldStyle} />
          )}

          {(configNode?.type === "zoneNode" || configNode?.type === "groupNode") && (
            <ZoneGroupConfigPanel tempData={tempData} setTempData={setTempData} textFieldStyle={textFieldStyle} />
          )}

          {configNode?.type === "serviceAi" && (
            <Box sx={{ mt: 1 }}>
              <Tabs
                value={serviceAiTab}
                onChange={(_, v) => setServiceAiTab(v)}
                sx={{ minHeight: 36, mb: 2, borderBottom: "1px solid #333" }}
                TabIndicatorProps={{ style: { backgroundColor: "#ff9800" } }}
              >
                <Tab value="general" label="General" sx={{ minHeight: 36, fontSize: 13, textTransform: "none" }} />
                <Tab value="detectionSettings" label="Detection Settings" sx={{ minHeight: 36, fontSize: 13, textTransform: "none" }} />
                <Tab value="detectionLogic" label="Detection Logic" sx={{ minHeight: 36, fontSize: 13, textTransform: "none" }} />
                <Tab value="library" label="Library" sx={{ minHeight: 36, fontSize: 13, textTransform: "none" }} />
              </Tabs>

              {/* minHeight always 640 so the dialog doesn't resize as you click tabs — maxHeight+
                  scroll only on detectionLogic/library, since only those tabs' content can exceed
                  it (code editor + live panel, or the module reference list); the shorter tabs
                  just get blank space below, no forced inner scrollbar. */}
              <Box sx={
                serviceAiTab === "detectionLogic" || serviceAiTab === "library"
                  ? { minHeight: 640, maxHeight: 640, overflowY: "auto", pr: 0.5, pt: 1 }
                  : { minHeight: 640, pr: 0.5, pt: 1 }
              }>

              {serviceAiTab === "general" && (
                <Stack spacing={2}>
                  <TextField fullWidth size="small" label="Service IP Address" placeholder="0.0.0.0" sx={textFieldStyle} value={tempData.ipAddress || ""} onChange={(e) => setTempData({ ...tempData, ipAddress: e.target.value })} />
                  <TextField fullWidth size="small" label="Display Model Name" placeholder="e.g. Helmet Detection" sx={textFieldStyle} value={tempData.modelName || ""} onChange={(e) => setTempData({ ...tempData, modelName: e.target.value })} />
                  <Divider sx={{ borderColor: "divider", my: 1 }} />
                  <TextField
                    select fullWidth size="small"
                    label="Source Code (deploy folder)"
                    sx={textFieldStyle}
                    value={tempData.sourceFolder || ""}
                    onChange={(e) => setTempData({ ...tempData, sourceFolder: e.target.value })}
                    SelectProps={{ native: true }}
                    disabled={gwLoading}
                    helperText="เลือก folder โค้ดที่จะ deploy ไปยัง serviceAi นี้"
                  >
                    <option value="">-- No deploy --</option>
                    {gwFolders.map((f) => (
                      <option key={f.name} value={f.name}>{f.name}</option>
                    ))}
                  </TextField>
                  <Divider sx={{ borderColor: "divider", my: 1 }} />

                  <Box>
                    <Typography sx={{ fontSize: 11, color: "text.secondary", mb: 2 }}>
                      Multiple models can coexist here and run concurrently —
                      add as many as you need, then assign which one each
                      camera uses on that camera's own config dialog. Picking
                      a file stages it below; it's actually sent to the
                      device when you click SAVE, not the instant you pick it.
                    </Typography>

                    <Button
                      component="label"
                      variant="contained"
                      fullWidth
                      startIcon={<FileUpload fontSize="small" />}
                      disabled={!tempData.ipAddress}
                      sx={{ bgcolor: "#ff9800", mb: 2, "&:hover": { bgcolor: "#f57c00" } }}
                    >
                      Add Model (.pt)
                      <input
                        type="file" accept=".pt" hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) setPendingModelFiles((prev) => [...prev, file]);
                        }}
                      />
                    </Button>

                    {pendingModelFiles.length > 0 && (
                      <Stack spacing={1} sx={{ mb: 2 }}>
                        {pendingModelFiles.map((file, idx) => (
                          <Box key={`${file.name}-${idx}`} sx={{
                            p: 1, borderRadius: "6px", display: "flex", alignItems: "center", gap: 1.5,
                            border: "1px dashed #ff9800",
                            bgcolor: "rgba(255,152,0,0.08)",
                          }}>
                            <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: "#ff9800", flexShrink: 0 }} />
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{file.name}</Typography>
                              <Typography sx={{ fontSize: 10.5, color: "text.secondary" }}>
                                Staged — will upload when you click SAVE
                              </Typography>
                            </Box>
                            <IconButton
                              size="small"
                              title="Remove"
                              onClick={() => setPendingModelFiles((prev) => prev.filter((_, i) => i !== idx))}
                              sx={{ color: "text.secondary" }}
                            >
                              <Delete fontSize="small" />
                            </IconButton>
                          </Box>
                        ))}
                      </Stack>
                    )}
                    {modelUploading && (
                      <Typography sx={{ fontSize: 12, color: "text.secondary", mb: 1 }}>Uploading staged model(s)…</Typography>
                    )}

                    {!tempData.ipAddress && (
                      <Typography sx={{ fontSize: 12, color: "warning.main" }}>
                        Set a Service IP Address above first.
                      </Typography>
                    )}
                    {tempData.ipAddress && deviceModelsLoading && (
                      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>Loading models from device…</Typography>
                    )}
                    {tempData.ipAddress && deviceModelsError && (
                      <Typography sx={{ fontSize: 12, color: "error.main" }}>
                        Couldn't reach {tempData.ipAddress}: {deviceModelsError}
                      </Typography>
                    )}
                    {tempData.ipAddress && !deviceModelsLoading && !deviceModelsError && deviceModels.length === 0 && (
                      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>No models uploaded yet.</Typography>
                    )}

                    <Stack spacing={1}>
                      {deviceModels.map((m) => {
                        const statusColor = m.status === "ready" ? "#4caf50" : m.status === "converting" ? "#2196f3" : "#f44336";
                        const statusLabel = m.status === "ready" ? "Ready" : m.status === "converting" ? "Converting…" : "Error";
                        return (
                          <Box key={m.id} sx={{
                            p: 1, borderRadius: "6px", display: "flex", alignItems: "center", gap: 1.5,
                            border: `1px solid ${isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)"}`,
                            bgcolor: isDark ? "rgba(255,255,255,0.02)" : "rgba(0,0,0,0.015)",
                          }}>
                            <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: statusColor, flexShrink: 0,
                              boxShadow: m.status === "converting" ? `0 0 6px ${statusColor}` : "none" }} />
                            <Box sx={{ flex: 1, minWidth: 0 }}>
                              <Typography sx={{ fontSize: 12, fontWeight: 700 }}>{m.label || m.filename}</Typography>
                              <Typography sx={{ fontSize: 10.5, color: "text.secondary" }}>
                                {statusLabel} · {m.filename}{m.uploaded_at ? ` · ${new Date(m.uploaded_at).toLocaleString()}` : ""}
                              </Typography>
                              {m.status === "error" && m.error && (
                                <Typography sx={{ fontSize: 10.5, color: "error.main", mt: 0.3, wordBreak: "break-word" }}>
                                  {m.error}
                                </Typography>
                              )}
                            </Box>
                            <IconButton
                              size="small"
                              title="Delete model"
                              onClick={async () => {
                                if (await showConfirm(`Delete model "${m.label || m.filename}"?`)) {
                                  deleteDeviceModel(tempData.ipAddress, m.id);
                                }
                              }}
                              sx={{ color: "error.main" }}
                            >
                              <Delete fontSize="small" />
                            </IconButton>
                          </Box>
                        );
                      })}
                    </Stack>
                  </Box>

                  <Divider sx={{ borderColor: "divider", my: 1 }} />
                  <TextField fullWidth size="small" label="Confidence Threshold" sx={textFieldStyle} value={tempData.conf || "0.25"} onChange={(e) => setTempData({ ...tempData, conf: e.target.value })} />
                </Stack>
              )}

              {serviceAiTab === "detectionSettings" && (
<Box>
  <Typography sx={{ fontSize: 11, color: "text.secondary", mb: 1.5 }}>
    Plain numbers, not code — the zone-duration/motion-tuning constants the
    built-in detection pipeline already uses. Saving takes effect on the next
    detection, no restart needed.
  </Typography>

  {detectionConfigStatus.loading && (
    <Typography sx={{ fontSize: 11, color: "text.secondary", mb: 1 }}>
      Loading current settings from device…
    </Typography>
  )}

  {detectionConfig && (
    <Stack spacing={2}>
      {/* ใช้ Grid container เพื่อแบ่งเป็นซ้ายขวา (อย่างละ 6 จาก 12 ส่วน) */}
      <Grid container spacing={2}>
        <Grid
          size={{
            xs: 12,
            sm: 6
          }}>
          <TextField
            fullWidth
            size="small"
            type="number"
            label="LIMIT_SEC"
            sx={textFieldStyle}
            helperText="Min. seconds in zone to count as OK (below → NG)"
            value={detectionConfig.LIMIT_SEC}
            onChange={(e) => setDetectionConfig({ 
              ...detectionConfig, 
              LIMIT_SEC: Number(e.target.value) 
            })}
          />
        </Grid>

        <Grid
          size={{
            xs: 12,
            sm: 6
          }}>
          <TextField
            fullWidth
            size="small"
            type="number"
            label="TRACK_TIMEOUT_SEC"
            sx={textFieldStyle}
            helperText="Seconds a track can go unseen before it's finalized/purged"
            value={detectionConfig.TRACK_TIMEOUT_SEC}
            onChange={(e) => setDetectionConfig({ 
              ...detectionConfig, 
              TRACK_TIMEOUT_SEC: Number(e.target.value) 
            })}
          />
        </Grid>

        <Grid
          size={{
            xs: 12,
            sm: 6
          }}>
          <TextField
            fullWidth
            size="small"
            type="number"
            label="RECOVER_THRESHOLD_SEC"
            sx={textFieldStyle}
            helperText="Max gap since last exit to 'recover' the original enter time"
            value={detectionConfig.RECOVER_THRESHOLD_SEC}
            onChange={(e) => setDetectionConfig({ 
              ...detectionConfig, 
              RECOVER_THRESHOLD_SEC: Number(e.target.value) 
            })}
          />
        </Grid>

        <Grid
          size={{
            xs: 12,
            sm: 6
          }}>
          <TextField
            fullWidth
            size="small"
            type="number"
            label="MAX_TRACK_AGE_SEC"
            sx={textFieldStyle}
            helperText="Max time in-zone before treated as stuck/abnormal (discarded)"
            value={detectionConfig.MAX_TRACK_AGE_SEC}
            onChange={(e) => setDetectionConfig({ 
              ...detectionConfig, 
              MAX_TRACK_AGE_SEC: Number(e.target.value) 
            })}
          />
        </Grid>

        <Grid
          size={{
            xs: 12,
            sm: 6
          }}>
          <TextField
            fullWidth
            size="small"
            type="number"
            label="OUTSIDE_DEBOUNCE"
            sx={textFieldStyle}
            helperText="Grace period (sec) after leaving zone before judging NG (jitter guard)"
            value={detectionConfig.OUTSIDE_DEBOUNCE}
            onChange={(e) => setDetectionConfig({ 
              ...detectionConfig, 
              OUTSIDE_DEBOUNCE: Number(e.target.value) 
            })}
          />
        </Grid>

        <Grid
          size={{
            xs: 12,
            sm: 6
          }}>
          <TextField
            fullWidth
            size="small"
            type="number"
            label="RECORD_COOLDOWN_SEC"
            sx={textFieldStyle}
            helperText="Per-camera cooldown after an OK, to suppress ID-flicker duplicates"
            value={detectionConfig.RECORD_COOLDOWN_SEC}
            onChange={(e) => setDetectionConfig({ 
              ...detectionConfig, 
              RECORD_COOLDOWN_SEC: Number(e.target.value) 
            })}
          />
        </Grid>

        <Grid
          size={{
            xs: 12,
            sm: 6
          }}>
          <TextField
            fullWidth
            size="small"
            type="number"
            label="MOVE_THRESHOLD"
            sx={textFieldStyle}
            helperText="Pixel-movement noise filter for motion detection"
            value={detectionConfig.MOVE_THRESHOLD}
            onChange={(e) => setDetectionConfig({ 
              ...detectionConfig, 
              MOVE_THRESHOLD: Number(e.target.value) 
            })}
          />
        </Grid>
      </Grid>

      <Divider sx={{ borderColor: "divider" }} />

      <FormControlLabel
        control={
          <Checkbox
            checked={detectionConfig.RECORD_ON_ENTRY !== false}
            onChange={(e) => setDetectionConfig({ 
              ...detectionConfig, 
              RECORD_ON_ENTRY: e.target.checked 
            })}
          />
        }
        label={
          <Box>
            <Typography sx={{ fontSize: 13 }}>
              Record video on ROI entry
            </Typography>
            <Typography sx={{ fontSize: 11, color: "text.secondary" }}>
              When checked, entering a zone starts video recording on this node — uncheck to track OK/NG only, without saving video.
            </Typography>
          </Box>
        }
      />

      <Button
        fullWidth
        size="small"
        variant="contained"
        disabled={detectionConfigStatus.saving}
        onClick={saveDetectionConfig}
        sx={{ 
          bgcolor: "#ff9800", 
          "&:hover": { bgcolor: "#f57c00" } 
        }}
      >
        {detectionConfigStatus.saving ? "Saving…" : "Save"}
      </Button>
    </Stack>
  )}
</Box>
              )}

              {serviceAiTab === "detectionLogic" && (
                <Box>
                  {gwFileLoading && (
                    <Typography sx={{ fontSize: 11, color: "text.secondary", mb: 1 }}>
                      Loading…
                    </Typography>
                  )}
                  <Grid container spacing={2}>
                    <Grid
                      size={{
                        xs: 12,
                        md: 7
                      }}>
                      <CodeEditor
                        value={gwContent}
                        onChange={(v: string) => { setGwContent(v); setGwDirty(true); }}
                        placeholder={PROJECT_LOGIC_TEMPLATE}
                        minHeight={480}
                      />
                      <Button
                        size="small" variant="contained" fullWidth sx={{ mt: 1, bgcolor: "#ff9800", "&:hover": { bgcolor: "#f57c00" } }}
                        disabled={gwSaving || gwFileLoading || !tempData.sourceFolder || !gwLoadOk}
                        onClick={saveGwFile}
                      >
                        {gwSaving ? "Saving…"
                          : !tempData.sourceFolder ? "Pick Source Code folder first"
                          : !(tempData.ipAddress || "").trim() ? "Set Service IP Address first"
                          : !gwLoadOk ? "Couldn't confirm file — reopen this tab to retry" : "Save"}
                      </Button>
                    </Grid>
                    <Grid
                      sx={{ display: "flex", flexDirection: "column" }}
                      size={{
                        xs: 12,
                        md: 5
                      }}>
                      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 0.5 }}>
                        <Typography sx={{ fontSize: 11, fontWeight: 700 }}>
                          Live incoming payloads {tempData.ipAddress ? `(${tempData.ipAddress})` : ""}
                        </Typography>
                        <Button
                          size="small" variant="outlined"
                          disabled={!tempData.ipAddress}
                          onClick={() => setDlLiveOn((v) => !v)}
                          sx={{
                            fontSize: 10.5, py: 0.2, minWidth: 0, textTransform: "none",
                            color: dlLiveOn ? "#f44336" : "#9ccc65",
                            borderColor: dlLiveOn ? "#f44336" : "#9ccc65",
                          }}
                        >
                          {dlLiveOn ? "■ Stop" : "▶ Live"}
                        </Button>
                      </Stack>
                      <Box
                        sx={{
                          p: 1, borderRadius: "6px", fontSize: 10.5, fontFamily: "monospace",
                          bgcolor: isDark ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.02)",
                          border: `1px solid ${isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.12)"}`,
                          flex: 1, minHeight: 140, overflowY: "auto", color: isDark ? "#9ccc65" : "#2e7d32",
                        }}
                      >
                        {!tempData.ipAddress ? (
                          <Box sx={{ color: "text.secondary" }}>Set Service IP Address in General tab to see live data.</Box>
                        ) : dlLivePayloads.length > 0 ? (
                          // Keep showing what was captured even after Stop — only an empty
                          // log falls back to a placeholder, so Stop never wipes the view.
                          (dlLivePayloads.map((p, i) => (
                            <div key={i} style={{ marginBottom: 6, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
                              {JSON.stringify(p)}
                            </div>
                          )))
                        ) : !dlLiveOn ? (
                          <Box sx={{ color: "text.secondary" }}>Click ▶ Live to start watching real incoming payloads (uses network — off by default).</Box>
                        ) : (
                          <Box sx={{ color: "text.secondary" }}>Waiting for detections…</Box>
                        )}
                      </Box>

                      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 1.5, mb: 0.5 }}>
                        <Typography sx={{ fontSize: 11, fontWeight: 700 }}>
                          Test Run output
                        </Typography>
                        <Button
                          size="small" variant="outlined"
                          disabled={dlTestStatus.testing || !gwContent.trim() || !tempData.ipAddress}
                          onClick={testProjectDetectionLogic}
                          sx={{
                            fontSize: 10.5, py: 0.2, minWidth: 0, textTransform: "none",
                            color: isDark ? "#9ccc65" : "#2e7d32",
                            borderColor: isDark ? "#9ccc65" : "#2e7d32",
                          }}
                        >
                          {dlTestStatus.testing ? "Running…" : "▶ Test Run"}
                        </Button>
                      </Stack>
                      {!tempData.ipAddress && (
                        <Typography sx={{ fontSize: 10.5, color: "text.secondary", mb: 0.5 }}>
                          Set Service IP Address in General tab to enable Test Run.
                        </Typography>
                      )}
                      <Box
                        sx={{
                          p: 1, borderRadius: "6px", fontSize: 10.5, fontFamily: "monospace",
                          bgcolor: dlTestResult?.error
                            ? (isDark ? "rgba(244,67,54,0.12)" : "rgba(244,67,54,0.06)")
                            : (isDark ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.02)"),
                          border: `1px solid ${dlTestResult?.error ? "#f44336" : (isDark ? "rgba(255,255,255,0.14)" : "rgba(0,0,0,0.12)")}`,
                          color: dlTestResult?.error ? "#f44336" : (isDark ? "#9ccc65" : "#2e7d32"),
                          flex: 1, minHeight: 140, overflowY: "auto",
                        }}
                      >
                        {!dlTestResult ? (
                          <Box sx={{ color: "text.secondary" }}>Click Test Run to see decide_status()'s result and print() output here.</Box>
                        ) : dlTestResult.error ? (
                          <div>✗ {dlTestResult.error}</div>
                        ) : (
                          <>
                            <div>decide_status → <b>{dlTestResult.status ?? "(no decide_status defined — default used)"}</b></div>
                            {dlTestResult.insert_defined && (
                              <div style={{ color: isDark ? "#bbb" : "#555", marginTop: 4, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
                                insert_detection_to_db defined — would be called with:{" "}
                                {JSON.stringify(dlTestResult.insert_would_call_with)}
                                <br />(preview only — Test Run never actually calls it, so this never writes to the real DB)
                              </div>
                            )}
                            {dlTestResult.logs.length > 0 && (
                              <div style={{ marginTop: 4 }}>
                                <div style={{ color: isDark ? "#bbb" : "#555" }}>print() output:</div>
                                {dlTestResult.logs.map((line, i) => <div key={i}>▸ {line}</div>)}
                              </div>
                            )}
                          </>
                        )}
                      </Box>
                    </Grid>
                  </Grid>
                </Box>
              )}

              {serviceAiTab === "library" && (
                <Box>
                  <Typography sx={{ fontSize: 11, color: "text.secondary", mb: 2 }}>
                    This is a reference, not a restriction — Detection Logic is real, unrestricted
                    Python, so technically any package installed on the device works. This just
                    lists what's already provided to you and what's actually installed on
                    Process_Jetson / Jetson_Base right now (same for both), so you don't have to
                    guess or open <code>requirements.txt</code> yourself.
                  </Typography>

                  {[
                    {
                      title: "Already given to you",
                      items: [
                        { name: "payload", desc: "dict — this detection's data: camera, object, zone, track_id, duration_sec, source.", example: 'zone = payload["zone"]' },
                        { name: "default_status", desc: "str — decide_status() only. The built-in pipeline's own OK/NG verdict — safe fallback.", example: "return default_status" },
                      ],
                    },
                    {
                      title: "Framework helper",
                      items: [
                        { name: "from database.db_manager import get_db_connection", desc: "Live pyodbc connection using this project's Database node config — auto-updates if that config changes, no restart needed.", example: 'conn = get_db_connection()\ncursor = conn.cursor()\ncursor.execute("SELECT ...")' },
                      ],
                    },
                    {
                      title: "Python standard library (always available, no install needed)",
                      items: [
                        { name: "uuid", desc: "Generate unique IDs.", example: "import uuid\nuuid.uuid4()" },
                        { name: "datetime", desc: "Timestamps.", example: "from datetime import datetime\ndatetime.now()" },
                        { name: "time", desc: "Delays, elapsed-time math.", example: "import time\ntime.time()" },
                        { name: "json", desc: "Encode/decode JSON.", example: "import json\njson.dumps(payload)" },
                        { name: "re", desc: "Regex matching.", example: 're.match(r"Zone\\\\d+", zone)' },
                        { name: "math", desc: "Basic math functions.", example: "import math\nmath.floor(duration_sec)" },
                      ],
                    },
                    {
                      title: "Installed packages on this device",
                      items: [
                        { name: "requests", desc: "HTTP calls — e.g. notify an external system.", example: 'import requests\nrequests.post(url, json={"status": status}, timeout=5)' },
                        { name: "pyodbc", desc: "Raw DB driver — get_db_connection() already uses this; only import directly for advanced cases.", example: "import pyodbc" },
                        { name: "numpy", desc: "Numeric/array math.", example: "import numpy as np" },
                        { name: "cv2 (opencv-python)", desc: "Image/video processing.", example: "import cv2" },
                        { name: "yaml (PyYAML)", desc: "Read/write YAML.", example: "import yaml" },
                      ],
                    },
                  ].map((section) => (
                    <Box key={section.title} sx={{ mb: 2.5 }}>
                      <Typography sx={{ fontSize: 12, fontWeight: 700, mb: 1 }}>
                        {section.title}
                      </Typography>
                      <Stack spacing={1}>
                        {section.items.map((item) => (
                          <Box
                            key={item.name}
                            sx={{
                              p: 1, borderRadius: "6px",
                              border: `1px solid ${isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)"}`,
                              bgcolor: isDark ? "rgba(255,255,255,0.02)" : "rgba(0,0,0,0.015)",
                            }}
                          >
                            <Typography sx={{ fontSize: 12, fontFamily: "monospace", fontWeight: 700, color: isDark ? "#9ccc65" : "#2e7d32" }}>
                              {item.name}
                            </Typography>
                            <Typography sx={{ fontSize: 11, color: "text.secondary", mt: 0.3, mb: 0.5 }}>
                              {item.desc}
                            </Typography>
                            <Box
                              component="pre"
                              sx={{
                                m: 0, p: 0.75, borderRadius: "4px", fontSize: 10.5, fontFamily: "monospace",
                                whiteSpace: "pre-wrap", wordBreak: "break-all",
                                bgcolor: isDark ? "rgba(0,0,0,0.3)" : "rgba(0,0,0,0.04)",
                                color: isDark ? "#ddd" : "#333",
                              }}
                            >
                              {item.example}
                            </Box>
                          </Box>
                        ))}
                      </Stack>
                    </Box>
                  ))}
                </Box>
              )}

              </Box>
            </Box>
          )}

          {configNode?.type === "webServer" && (
            <WebServerConfigPanel tempData={tempData} setTempData={setTempData} textFieldStyle={textFieldStyle} />
          )}

          {configNode?.type === "database" && (
            <DatabaseConfigPanel
              tempData={tempData} setTempData={setTempData} textFieldStyle={textFieldStyle}
              getConnectedServiceAiIp={getConnectedServiceAiIp}
              dbConfigStatus={dbConfigStatus} dbConfigMismatch={dbConfigMismatch}
              testDbConfigOnDevice={testDbConfigOnDevice} pushDbConfigToDevice={pushDbConfigToDevice}
            />
          )}

          {configNode?.type === "tagNode" && (
            <TagConfigPanel tempData={tempData} setTempData={setTempData} textFieldStyle={textFieldStyle} />
          )}

          {configNode?.type === "precisionMfg" && (
            <PrecisionMfgConfigPanel tempData={tempData} setTempData={setTempData} textFieldStyle={textFieldStyle} />
          )}

          {configNode?.type === "lineNode" && (
            <LineConfigPanel tempData={tempData} setTempData={setTempData} textFieldStyle={textFieldStyle} />
          )}

          {configNode?.type === "rackServer" && (
            <RackServerConfigPanel tempData={tempData} setTempData={setTempData} textFieldStyle={textFieldStyle} />
          )}
          {configNode?.type === "shapeNode" && (
            <ShapeConfigPanel tempData={tempData} setTempData={setTempData} textFieldStyle={textFieldStyle} />
          )}
          {configNode?.type === "mqttBroker" && (
            <MqttBrokerConfigPanel
              tempData={tempData} setTempData={setTempData} textFieldStyle={textFieldStyle}
              configNode={configNode} getConnectedServiceAiNode={getConnectedServiceAiNode}
            />
          )}
{(configNode?.type === "valve-twoway" || configNode?.type === "valve-gate") && (
  <Stack spacing={2} sx={{ mt: 1 }}>
 
    {/* ── Valve Properties (เดิม) ── */}
    <Typography variant="subtitle2" sx={{ color: "warning.main" }}>
      Gateway Properties
    </Typography>
    <TextField
      fullWidth size="small" label="Label" sx={textFieldStyle}
      value={tempData.label || ""}
      onChange={(e) => setTempData({ ...tempData, label: e.target.value })}
    />
    <TextField
      fullWidth size="small" label="Valve State" select sx={textFieldStyle}
      value={tempData.valveState || "closed"}
      onChange={(e) => setTempData({ ...tempData, valveState: e.target.value })}
      SelectProps={{ native: true }}
    >
      <option value="open">Open</option>
      <option value="closed">Closed</option>
      <option value="partial">Partial</option>
    </TextField>
    <TextField
      fullWidth size="small" label="Rotation (deg)" select sx={textFieldStyle}
      value={tempData.rotation || 0}
      onChange={(e) => setTempData({ ...tempData, rotation: Number(e.target.value) })}
      SelectProps={{ native: true }}
    >
      <option value={0}>0° (Horizontal)</option>
      <option value={90}>90° (Vertical)</option>
      <option value={180}>180°</option>
      <option value={270}>270°</option>
    </TextField>
    <TextField
      fullWidth size="small" label="Color (Hex)" sx={textFieldStyle}
      value={tempData.color || "#888"}
      onChange={(e) => setTempData({ ...tempData, color: e.target.value })}
    />
 
    {/* ── Divider ── */}
    <Divider sx={{ borderColor: "#333" }} />
 
    {/* ── GatewayNode Section ── */}
    <Typography variant="subtitle2" sx={{ color: "#4dbeff" }}>
      🔗 Link GatewayNode Folder
    </Typography>
 
    {/* Folder dropdown */}
    <Stack direction="row" spacing={1} alignItems="center">
      <TextField
        select fullWidth size="small" 
        sx={textFieldStyle}
        value={gwSelFolder}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
          const folder = e.target.value;
          setGwSelFolder(folder);
          setGwSelFile("");
          setGwContent("");
          setGwFilename("");
          setGwDirty(false);
        }}
        SelectProps={{ native: true }}
        disabled={gwLoading}
      >
        <option value="">-- Select folder --</option>
        {gwFolders.map((f) => (
          <option key={f.name} value={f.name}>
            {f.name}
            {f.detection_files.length > 0
              ? ` (${f.detection_files.length} files)`
              : " (no detection)"}
          </option>
        ))}
      </TextField>
    </Stack>
 
    {/* File list — แสดงเมื่อเลือก folder แล้ว */}
    {gwSelFolder && (() => {
      const folder = gwFolders.find((f) => f.name === gwSelFolder);
      if (!folder) return null;
 
      if (folder.detection_files.length === 0) {
        return (
          <Typography sx={{ fontSize: 12, color: "#666", pl: 1 }}>
            No .py files found in detection/
          </Typography>
        );
      }
 
      return (
        <Stack spacing={0.5}>
          <Typography sx={{ fontSize: 11, color: "#888", letterSpacing: "0.08em", textTransform: "uppercase" }}>
            Detection Files
          </Typography>
          {folder.detection_files.map((relPath) => {
            const fname = relPath.split("/").pop() || relPath;
            const isSelected = gwSelFile === relPath;
            return (
              <Box
                key={relPath}
                onClick={async () => {
                  if (isSelected) return;
                  setGwSelFile(relPath);
                  await loadGwFile(relPath);
                }}
                sx={{
                  display: "flex", alignItems: "center", gap: 1,
                  px: 1.5, py: 0.8,
                  borderRadius: 1,
                  border: `1px solid ${isSelected ? "#4dbeff" : "#333"}`,
                  bgcolor: isSelected ? "rgba(77,190,255,0.08)" : "transparent",
                  cursor: "pointer",
                  transition: "all 0.15s",
                  "&:hover": { borderColor: "#4dbeff", bgcolor: "rgba(77,190,255,0.05)" },
                }}
              >
                {/* Python icon */}
                <Box
                  component="img"
                  src="/python.png"
                  alt="py"
                  sx={{ width: 16, height: 16, objectFit: "contain", flexShrink: 0 }}
                  onError={(e: any) => { e.target.style.display = "none"; }}
                />
                <Typography sx={{ fontSize: 12, color: isSelected ? "#4dbeff" : "#ccc", flex: 1 }}>
                  {fname}
                </Typography>
                <Typography sx={{ fontSize: 10, color: "#555" }}>
                  {relPath}
                </Typography>
              </Box>
            );
          })}
        </Stack>
      );
    })()}
 
    {/* Code Editor — แสดงเมื่อเลือกไฟล์แล้ว */}
    {gwSelFile && (
      <Box sx={{ mt: 1 }}>
        {/* Editor header */}
        <Box sx={{
          display: "flex", alignItems: "center", gap: 1,
          px: 1.5, py: 0.75,
          bgcolor: "#0d0d0d",
          border: "1px solid #333",
          borderBottom: "none",
          borderRadius: "6px 6px 0 0",
        }}>
          <Typography sx={{ fontSize: 11, color: "#4dbeff", fontFamily: "monospace", flex: 1 }}>
            {gwFilename || gwSelFile}
            {gwDirty && <span style={{ color: "#fbc02d", marginLeft: 6 }}>●</span>}
          </Typography>
          {gwFileLoading && <CircularProgress size={14} color="inherit" sx={{ color: "#888" }} />}
          <Typography sx={{ fontSize: 10, color: "#555" }}>Ctrl+S</Typography>
          <Button
            size="small" variant="outlined" color="success"
            disabled={!gwDirty || gwSaving}
            onClick={saveGwFile}
            sx={{
              fontSize: 11, fontWeight: 600, minWidth: "auto",
              px: 1.5, py: 0.3,
              "&:disabled": { borderColor: "#333", color: "#555" },
            }}
          >
            {gwSaving ? "Saving…" : "Save"}
          </Button>
        </Box>
 
        {/* Editor body: line numbers + textarea */}
        <Box sx={{
          display: "flex",
          border: "1px solid #333",
          borderRadius: "0 0 6px 6px",
          overflow: "hidden",
          height: 420,
        }}>
          {/* Line numbers */}
          <Box
            ref={gwLineNumRef}
            sx={{
              width: 48, flexShrink: 0,
              bgcolor: "#16161e",
              borderRight: "1px solid #292e42",
              overflowY: "hidden",
              userSelect: "none",
              pt: "12px",
              textAlign: "right",
            }}
          >
            {gwContent.split("\n").map((_, i) => (
              <Typography
                key={i}
                sx={{
                  fontSize: 11, lineHeight: "20px",
                  color: "#3b4261", fontFamily: "monospace",
                  pr: "8px",
                }}
              >
                {i + 1}
              </Typography>
            ))}
          </Box>
 
          {/* Textarea */}
          <Box
            component="textarea"
            ref={gwEditorRef}
            value={gwContent}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => {
              setGwContent(e.target.value);
              setGwDirty(true);
            }}
            onScroll={syncGwScroll}
            spellCheck={false}
            disabled={gwFileLoading}
            sx={{
              flex: 1,
              bgcolor: "#1a1b26",
              color: "#c0caf5",
              border: "none",
              outline: "none",
              resize: "none",
              fontFamily: "monospace",
              fontSize: 12,
              lineHeight: "20px",
              p: "12px 14px",
              overflowY: "auto",
              tabSize: 4,
              "&:disabled": { opacity: 0.5 },
            }}
          />
        </Box>

        {/* Footer hint */}
        <Typography sx={{ fontSize: 10, color: "#555", mt: 0.5, textAlign: "right" }}>
          {gwContent.split("\n").length} lines · {gwSelFile}
        </Typography>
      </Box>
    )}
 
  </Stack>
)}
        </DialogContent>
        <DialogActions sx={{ p: 2, borderTop: "1px solid #333" }}>
          <Button onClick={() => setConfigNode(null)} size="small" color="error">Cancel</Button>
          <Button onClick={saveConfig} variant="contained" size="small" sx={{ bgcolor: "#1976d2" }}>Save</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={projectDialogOpen} onClose={() => setProjectDialogOpen(false)} maxWidth="xs" fullWidth
        PaperProps={{ sx: { bgcolor: "background.paper", backgroundImage: "none", border: "1px solid", borderColor: "divider", borderRadius: 2, boxShadow: (theme) => theme.palette.mode === "dark" ? 24 : 3 } }}>
        <DialogTitle>Project Name</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus fullWidth size="small" label="Project Name" placeholder="เช่น factory-line-1"
            sx={{ mt: 1, ...textFieldStyle }}
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { setProjectDialogOpen(false); openApplyDialog(); } }}
          />
          {isSuperadmin && (
            <FormControl fullWidth size="small" sx={{ mt: 2, ...textFieldStyle }}>
              <InputLabel id="new-diagram-process-label">Department</InputLabel>
              <Select
                labelId="new-diagram-process-label"
                label="Department"
                value={newDiagramProcess}
                onChange={(e) => setNewDiagramProcess(e.target.value)}
              >
                {availableProcesses.map((p) => (
                  <MenuItem key={p} value={p}>{p}</MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => {setProjectDialogOpen(false);setIsStreaming(false);setLiveStreamUrl(null);}} sx={{ color: "#bbb" }}>Cancel</Button>
          <Button onClick={() => { setProjectDialogOpen(false); openApplyDialog(); }} variant="contained" sx={{ bgcolor: "#ff9800", "&:hover": { bgcolor: "#f57c00" } }}>Next</Button>
        </DialogActions>
      </Dialog>

      {/* ── Apply Options Dialog ── */}
      <ApplyDialog
        open={applyDialogOpen}
        onClose={() => setApplyDialogOpen(false)}
        nodes={nodes}
        applyDeploy={applyDeploy}
        setApplyDeploy={setApplyDeploy}
        selectedServiceAiIds={selectedServiceAiIds}
        setSelectedServiceAiIds={setSelectedServiceAiIds}
        onApply={() => { setApplyDialogOpen(false); handleApply({ deploy: applyDeploy, selectedIds: selectedServiceAiIds }); }}
      />

      {/* ── Copy Detection Logic to other AI Service nodes ── */}
      <Dialog open={bulkCopyDialogOpen} onClose={() => setBulkCopyDialogOpen(false)} maxWidth="sm" fullWidth
        PaperProps={{ sx: { bgcolor: "background.paper", backgroundImage: "none", border: "1px solid #2a2a2a" } }}>
        <DialogTitle sx={{ borderBottom: "1px solid #222", pb: 1.5 }}>
          <Typography sx={{ color: "#fff", fontWeight: 700, fontSize: "1rem", lineHeight: 1.2 }}>Copy Detection Logic</Typography>
          <Typography sx={{ color: "#666", fontSize: "0.72rem" }}>
            Overwrites the selected devices' saved script with the code currently in the editor — same as pressing Save on each one individually.
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ pt: 2.5 }}>
          {(() => {
            const targetNodes = nodes.filter((n) => n.type === "serviceAi" && n.id !== configNode?.id && n.data?.ipAddress);
            const allSelected = targetNodes.length > 0 && targetNodes.every((n) => bulkCopyTargetIds.has(n.id));
            const toggleAll = () => allSelected
              ? setBulkCopyTargetIds(new Set())
              : setBulkCopyTargetIds(new Set(targetNodes.map((n) => n.id)));
            return (
              <Box>
                <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1 }}>
                  <Chip label={`${bulkCopyTargetIds.size} / ${targetNodes.length} selected`} size="small"
                    sx={{ height: 18, fontSize: "0.68rem", bgcolor: "#1e3a5f", color: "#64b5f6" }} />
                  <FormControlLabel
                    control={<Checkbox size="small" checked={allSelected} indeterminate={!allSelected && bulkCopyTargetIds.size > 0} onChange={toggleAll} />}
                    label={<Typography sx={{ color: "#888", fontSize: "0.78rem" }}>All</Typography>}
                    sx={{ m: 0 }}
                  />
                </Box>
                <Stack spacing={1} sx={{ maxHeight: 320, overflow: "auto", pr: 0.5 }}>
                  {targetNodes.length === 0 ? (
                    <Typography sx={{ color: "#444", fontSize: "0.85rem", textAlign: "center", py: 3 }}>
                      No other AI Service nodes with an IP address in this project
                    </Typography>
                  ) : targetNodes.map((n) => {
                    const isChecked = bulkCopyTargetIds.has(n.id);
                    return (
                      <Paper key={n.id} elevation={0} onClick={() =>
                        setBulkCopyTargetIds((prev) => { const next = new Set(prev); if (isChecked) next.delete(n.id); else next.add(n.id); return next; })
                      } sx={{
                        p: 1.2, display: "flex", alignItems: "center", cursor: "pointer",
                        bgcolor: isChecked ? "rgba(25,118,210,0.12)" : "rgba(255,255,255,0.02)",
                        border: `1px solid ${isChecked ? "#1976d2" : "#2a2a2a"}`, borderRadius: 1,
                        transition: "border-color 0.15s, background 0.15s",
                        "&:hover": { borderColor: isChecked ? "#1976d2" : "#444", bgcolor: isChecked ? "rgba(25,118,210,0.08)" : "rgba(255,255,255,0.04)" },
                      }}>
                        <Checkbox size="small" checked={isChecked} sx={{ pointerEvents: "none", mr: 1, p: 0 }} />
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                          <Typography sx={{ color: "#fff", fontWeight: 700, fontSize: "0.85rem", fontFamily: "monospace" }}>
                            {n.data?.ipAddress as string}
                          </Typography>
                          {typeof n.data?.modelName === "string" && n.data.modelName && (
                            <Typography sx={{ color: "#888", fontSize: "0.72rem" }}>{n.data.modelName as string}</Typography>
                          )}
                        </Box>
                      </Paper>
                    );
                  })}
                </Stack>
              </Box>
            );
          })()}
        </DialogContent>
        <DialogActions sx={{ px: 2.5, pb: 2, pt: 1.5, borderTop: "1px solid #222" }}>
          <Button onClick={() => setBulkCopyDialogOpen(false)} sx={{ color: "#bbb" }} size="small">Cancel</Button>
          <Box sx={{ flex: 1 }} />
          <Button
            size="small" variant="contained"
            disabled={bulkCopyTargetIds.size === 0 || bulkCopyStatus.saving}
            onClick={bulkCopyDetectionLogic}
            sx={{ bgcolor: "#ff9800", "&:hover": { bgcolor: "#f57c00" }, px: 3, fontWeight: 700 }}>
            {bulkCopyStatus.saving ? "Copying…" : `Copy to ${bulkCopyTargetIds.size || ""}`}
          </Button>
        </DialogActions>
      </Dialog>

      {mainAlertDialogEl}
    </Box>
  );
};

export default ScadaAiMapping;
