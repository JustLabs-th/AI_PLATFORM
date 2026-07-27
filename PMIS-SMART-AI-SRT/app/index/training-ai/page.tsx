"use client";

import axios from "axios";
import React, { useState, useRef, useEffect, useCallback } from "react";
import ProtectedRoute from "../../../components/ProtectedRoute";
import {
  useTheme,
  Typography,
  Box,
  Button,
  Paper,
  Divider,
  Stack,
  IconButton,
  TextField,
  Tooltip,
  Chip,
  Alert,
  ToggleButton,
  ToggleButtonGroup,
  CircularProgress,
  LinearProgress,
  alpha,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Fab, 
  Popover
} from "@mui/material";
import {
  Save,
  Trash2,
  FolderOpen,
  FileJson,
  BrainCircuit,
  Check,
  Download,
  Undo,
  X
} from "lucide-react";
import { Label as LabelIcon } from "@mui/icons-material";
import JSZip from "jszip";
import ModelTrainingTab from "./training";
import ScadaAiMapping from "./scada";
import ModelTesting from "./test_model";
import FatoryMapping from "./factory_mapping";
import {exportZipModule} from "../../callback/index";
import { showSnackbar } from "@/components/snackbar";

// Index -> URL slug for each tab, so the sidebar's "AI Vision Studio" submenu
// can deep-link straight into a specific tab (?tab=<slug>) instead of only
// landing on tab 0 and forcing a click through the in-page Tabs bar. Order
// matches the Tab components below 1:1.
const TRAINING_AI_TAB_SLUGS = ["training", "testing", "labeling", "mimic", "factory", "deploy"];
// Same event name the sidebar dispatches on submenu click — lets an already-
// mounted instance of this page switch tabs without a full navigation/remount
// (Next.js doesn't remount this page for a same-route query-string change, so
// a plain useEffect(..., []) reading window.location.search once on mount
// wouldn't see a later click). Mirrors the existing "themeChanged" custom-
// event pattern already used between Navbar and app/providers.tsx.
const TRAINING_AI_TAB_EVENT = "trainingAiTabChange";

// ===== TYPES =====

interface AutoLabelModel {
  sessionId: string;
  modelName: string;
  mAP50: number | null;
  mAP5095: number | null;   
  classes: string[];
  hasBestPt: boolean;
}

interface Point {
  x: number;
  y: number;
}

interface BboxLabel {
  type: "bbox";
  x: number;
  y: number;
  width: number;
  height: number;
  id: string;
  name: string;
  color?: string;
}

interface PolygonLabel {
  type: "polygon";
  points: Point[];
  id: string;
  name: string;
  color?: string;
}

type Label = BboxLabel | PolygonLabel;

interface ImageFileData {
  file: File;
  preview: string;
  labels: Label[];
}

// ===== HELPERS =====
const getColorFromName = (name: string) => {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const h = hash % 360;
  return `hsl(${h}, 70%, 50%)`;
};

const VisionLabSystem: React.FC = () => {
  const theme = useTheme();
  const [activeTab, setActiveTab] = useState(0);

  // ── Deep-link support for the sidebar's "AI Vision Studio" submenu ──────
  // Read the initial tab from ?tab=<slug> once on mount (plain
  // window.location.search, not next/navigation's useSearchParams — avoids
  // that hook's Suspense-boundary requirement for a page this dynamic).
  useEffect(() => {
    const slug = new URLSearchParams(window.location.search).get("tab");
    const idx = slug ? TRAINING_AI_TAB_SLUGS.indexOf(slug) : -1;
    if (idx >= 0) setActiveTab(idx);
  }, []);

  // The sidebar dispatches this when its submenu is clicked while this page
  // is ALREADY mounted (same route, so Next.js doesn't remount it just for a
  // query-string change — the mount-effect above wouldn't see a later click).
  useEffect(() => {
    const onTabEvent = (e: Event) => {
      const idx = (e as CustomEvent<number>).detail;
      if (typeof idx === "number") setActiveTab(idx);
    };
    window.addEventListener(TRAINING_AI_TAB_EVENT, onTabEvent);
    return () => window.removeEventListener(TRAINING_AI_TAB_EVENT, onTabEvent);
  }, []);

  const greenPrimary = "#00e676";
  const [isEditorMode, setIsEditorMode] = useState(false);
  // Drawing states
  const [drawMode, setDrawMode] = useState<"bbox" | "polygon">("bbox");
  const [isDrawing, setIsDrawing] = useState(false);
  const [startPos, setStartPos] = useState({ x: 0, y: 0 });
  const [currentRect, setCurrentRect] = useState<BboxLabel | null>(null);
  const [polygonPoints, setPolygonPoints] = useState<Point[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // Image states
  const [imageFiles, setImageFiles] = useState<Record<string, ImageFileData>>({});
  const [selectedImageName, setSelectedImageName] = useState<string | null>(null);
  const [batchImageObject, setBatchImageObject] = useState<HTMLImageElement | null>(null);
  const [allLabelClasses, setAllLabelClasses] = useState<string[]>([]);
  const [activeDrawClass, setActiveDrawClass] = useState<string | null>(null);
  const gtImportRef = useRef<HTMLInputElement>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [autoLabelModels, setAutoLabelModels] = useState<AutoLabelModel[]>([]);
  const [autoLabelLoading, setAutoLabelLoading] = useState(false);
  const [selectedAutoModel, setSelectedAutoModel] = useState<AutoLabelModel | null>(null);
  const [autoLabelRunning, setAutoLabelRunning] = useState(false);
  const [autoLabelProgress, setAutoLabelProgress] = useState(0);
  const [autoLabelConf, setAutoLabelConf] = useState(0.25);
  const autoLabelBtnRef = useRef<HTMLButtonElement>(null);
  const [autoLabelPanelOpen, setAutoLabelPanelOpen] = useState(false);
  
  const [userData, setUserData] = useState<any>(null);
    useEffect(()=>{
      try{
          // New AI Service API's User object — a single object (not an array),
          // written by saveSession() in lib/aiAuth.ts at login.
          const raw = localStorage.getItem("userData");
          if (raw) {
            setUserData(JSON.parse(raw));
          }
      }catch(e){
        console.log(e)
      }
    },[])
   

  // Update class list
  useEffect(() => {
    const classes = new Set<string>();
    Object.values(imageFiles).forEach((img) => {
      img.labels.forEach((l) => classes.add(l.name));
    });
    setAllLabelClasses(Array.from(classes));
  }, [imageFiles]);

  // Load image when selection changes
  useEffect(() => {
    if (activeTab === 2 && selectedImageName && imageFiles[selectedImageName]) {
      const img = new Image();
      img.src = imageFiles[selectedImageName].preview;
      img.onload = () => setBatchImageObject(img);
    }
  }, [selectedImageName, imageFiles, activeTab]);

  // ===== FILE HANDLERS =====
  const handleBulkImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    const newImageData: Record<string, ImageFileData> = { ...imageFiles };

    files.forEach((file) => {
      if (file.type.startsWith("image/")) {
        if (!newImageData[file.name]) {
          newImageData[file.name] = {
            file,
            preview: URL.createObjectURL(file),
            labels: [],
          };
        }
      }
    });

    setImageFiles(newImageData);
    if (!selectedImageName && files.length > 0) {
      const firstImg = files.find((f) => f.type.startsWith("image/"));
      if (firstImg) setSelectedImageName(firstImg.name);
    }
    e.target.value = "";
  };

  const fetchAutoLabelModels = useCallback(async () => {
    setAutoLabelLoading(true);
    try {
      const SERVER_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://192.168.97.79:8000';
      const treeRes = await fetch(`${SERVER_BASE}/api/files/tree?root_path=runs`);
      if (!treeRes.ok) return;
      const tree = await treeRes.json();
      
      const sessions = tree.children
        ?.filter((n: any) => n.type === 'directory' && n.name.startsWith('train_'))
        .map((n: any) => {
          const weightsDir = n.children?.find((c: any) => c.name === 'weights');
          return {
            sessionId: n.name.replace('train_', ''),
            hasBestPt: !!weightsDir?.children?.find((c: any) => c.name === 'best.pt'),
          };
        })
        .filter((s: any) => s.hasBestPt) ?? [];

      const infos = await Promise.all(
        sessions.map(async (s: any) => {
          try {
            const r = await fetch(`${SERVER_BASE}/api/session/${s.sessionId}/info`);
            if (!r.ok) return null;
            const d = await r.json();
            return {
              sessionId: s.sessionId,
              modelName: d.model_name ?? `session_${s.sessionId}`,
              mAP50: d.final_metrics?.mAP50 ?? null,
              mAP5095: d.final_metrics?.mAP5095 ?? null, 
              classes: d.classes ?? [],
              hasBestPt: true,
            } as AutoLabelModel;
          } catch { return null; }
        })
      );
      setAutoLabelModels(infos.filter(Boolean) as AutoLabelModel[]);
    } finally {
      setAutoLabelLoading(false);
    }
  }, []);

  // โหลด models เมื่อเปิด Tab 2
  useEffect(() => {
    if (activeTab === 2) fetchAutoLabelModels();
  }, [activeTab, fetchAutoLabelModels]);

  // ── function Auto Label ──
const runAutoLabel = async () => {
  if (!selectedAutoModel || Object.keys(imageFiles).length === 0) return;
  
  const SERVER_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://192.168.97.79:8000';
  setAutoLabelRunning(true);
  setAutoLabelProgress(0);

  const entries = Object.entries(imageFiles);
  let done = 0;

  for (const [imageName, data] of entries) {
    try {
      const imgSize = await new Promise<{ w: number; h: number }>((resolve) => {
        const img = new Image();
        img.onload = () => { resolve({ w: img.width, h: img.height }); };
        img.src = data.preview;
      });

      const formData = new FormData();
      formData.append('file', data.file);
      formData.append('conf', String(autoLabelConf));

      const res = await fetch(
        `${SERVER_BASE}/api/session/${selectedAutoModel.sessionId}/predict`,
        { method: 'POST', body: formData }
      );

      // ── DEBUG: ดู response จริงๆ ──
      const responseText = await res.text();

      if (res.ok) {
        let result: any;
        try { result = JSON.parse(responseText); } 
        catch { console.error('JSON parse failed:', responseText); continue; }

        const newLabels: Label[] = (result.predictions ?? []).map((p: any) => {

          let x: number, y: number, width: number, height: number;

          if (p.x_center !== undefined) {
            x      = (p.x_center - p.width / 2)  * imgSize.w;
            y      = (p.y_center - p.height / 2) * imgSize.h;
            width  = p.width  * imgSize.w;
            height = p.height * imgSize.h;
          } else if (p.x1 !== undefined) {
            const isNorm = p.x1 <= 1 && p.y1 <= 1;
            x      = isNorm ? p.x1 * imgSize.w : p.x1;
            y      = isNorm ? p.y1 * imgSize.h : p.y1;
            width  = isNorm ? (p.x2 - p.x1) * imgSize.w : p.x2 - p.x1;
            height = isNorm ? (p.y2 - p.y1) * imgSize.h : p.y2 - p.y1;
          } else {
            const isNorm = p.x <= 1 && p.y <= 1 && p.width <= 1 && p.height <= 1;
            x      = isNorm ? p.x * imgSize.w      : p.x;
            y      = isNorm ? p.y * imgSize.h      : p.y;
            width  = isNorm ? p.width  * imgSize.w : p.width;
            height = isNorm ? p.height * imgSize.h : p.height;
          }

          return {
            type: 'bbox' as const,
            id: `auto_${Date.now()}_${Math.random().toString(36).substr(2, 5)}`,
            name: p.class_name ?? p.name ?? p.label ?? p.class ?? 'object',
            x: Math.round(x),
            y: Math.round(y),
            width:  Math.round(width),
            height: Math.round(height),
          };
        }).filter((l: BboxLabel) => l.width > 2 && l.height > 2);

        if (newLabels.length > 0) {
          setImageFiles(prev => ({
            ...prev,
            [imageName]: {
              ...prev[imageName],
              labels: [
                ...prev[imageName].labels.filter(l => !l.id.startsWith('auto_')),
                ...newLabels,
              ],
            },
          }));
        }
      } else {
        showSnackbar(`API error ${res.status} — check console`, 'error');
      }
    } catch (e) {
      console.error(`[AutoLabel] failed for ${imageName}:`, e);
    }

    done++;
    setAutoLabelProgress(Math.round((done / entries.length) * 100));
  }

  setAutoLabelRunning(false);
  showSnackbar(`Auto labeled ${entries.length} images`, 'success');
};

  // ===== GT IMPORT/EXPORT =====
  const handleGTImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const reader = new FileReader();
      reader.onload = (event) => {
        const json = JSON.parse(event.target?.result as string);
        const updatedFiles = { ...imageFiles };

        Object.keys(json).forEach((fname) => {
          if (updatedFiles[fname]) {
            updatedFiles[fname].labels = json[fname].labels || [];
          }
        });

        setImageFiles(updatedFiles);
      };
      reader.readAsText(file);
    } catch (err) {
      showSnackbar("Invalid .gt format","error");
    }
    e.target.value = "";
  };

  const exportGT = () => {
    if (Object.keys(imageFiles).length === 0) {
      showSnackbar("No data to export!","warning");
      return;
    }

    const data: Record<string, { labels: Label[] }> = {};
    Object.entries(imageFiles).forEach(([name, img]) => {
      data[name] = { labels: img.labels };
    });

    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vision_lab_labels_${Date.now()}.gt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // ===== YOLO EXPORT =====
  const [exportProgress, setExportProgress] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState("");
  
  const exportYOLO = async () => {
    if (Object.keys(imageFiles).length === 0) {
      return showSnackbar("No images to export!","warning");
    }
  
    setIsExporting(true);
    setExportProgress(0);
    setExportStatus("Preparing dataset...");
  
    const entries = Object.entries(imageFiles);
    const total = entries.length;
    const classNames = Array.from(
      new Set(Object.values(imageFiles).flatMap(img => img.labels.map(l => l.name)))
    ).sort();
  
    // สร้าง unique session ID
    const sessionId = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
    try {
      let count = 0;
  
      for (let i = 0; i < entries.length; i++) {
        const [imageName, data] = entries[i];
        const isLast = i === entries.length - 1;
  
        const rand = Math.random();
        const split = rand < 0.7 ? "train" : rand < 0.9 ? "valid" : "test";
  
        setExportStatus(`Processing ${imageName}... (${i + 1}/${total})`);
  
        const imgSize = await new Promise<{w: number, h: number}>((resolve) => {
          const img = new Image();
          img.onload = () => {
            resolve({w: img.width, h: img.height});
            img.src = "";
          };
          img.src = data.preview;
        });
  
        const labelContent = data.labels
          .map((l: any) => convertToYOLO(l, imgSize.w, imgSize.h, classNames))
          .join("\n");
  
        const formData = new FormData();
        formData.append("file", data.file);
        formData.append("imageName", imageName);
        formData.append("labelContent", labelContent);
        formData.append("split", split);
        formData.append("classNames", JSON.stringify(classNames));
        formData.append("isLast", isLast.toString());
  
        // ส่ง sessionId ผ่าน exportZipModule
        const response = await exportZipModule(formData, sessionId);
  
        count++;
        const progress = Math.round((count / total) * 100);
        setExportProgress(progress);
  
        if (isLast && response.downloadUrl) {
          setExportStatus("Downloading...");
        
          try {
            const res = await axios.get(response.downloadUrl, {
              responseType: 'blob', // สำคัญมาก: บอกว่าจะรับไฟล์
            });
        
            const url = window.URL.createObjectURL(new Blob([res.data]));
            const link = document.createElement("a");
            link.href = url;
            link.setAttribute("download", `yolo_dataset_${sessionId}.zip`);
            document.body.appendChild(link);
            link.click();
            
            // Cleanup
            window.URL.revokeObjectURL(url);
            document.body.removeChild(link);
            
            setExportStatus("Export completed!");
          } catch (err) {
            console.error("Download failed:", err);
            // หาก Axios ติดบล็อก ให้ลองเปิด URL ในหน้าใหม่แทน
            window.open(response.downloadUrl, '_blank');
          }
        }
      }
  
    } catch (error) {
      console.error("Export error:", error);
      setExportStatus("Export failed");
      showSnackbar("Export failed: " + (error as Error).message,"error");
    } finally {
      setTimeout(() => {
        setIsExporting(false);
        setExportProgress(0);
        setExportStatus("");
      }, 2000);
    }
  };
  
  const convertToYOLO = (
    label: any, 
    imgWidth: number, 
    imgHeight: number,
    classNames: string[]
  ): string => {
    const classId = classNames.indexOf(label.name);
    
    if (classId === -1) {
      console.warn(`Class "${label.name}" not found in classNames`);
      return "";
    }
    
    if (label.type === "bbox") {
      // Bounding Box format: class_id x_center y_center width height
      const xCenter = (label.x + label.width / 2) / imgWidth;
      const yCenter = (label.y + label.height / 2) / imgHeight;
      const width = label.width / imgWidth;
      const height = label.height / imgHeight;
      
      return `${classId} ${xCenter.toFixed(6)} ${yCenter.toFixed(6)} ${width.toFixed(6)} ${height.toFixed(6)}`;
    } else if (label.type === "polygon") {
      // Polygon Segmentation format: class_id x1 y1 x2 y2 x3 y3 ...
      const normalizedPoints = label.points
        .map((p: any) => `${(p.x / imgWidth).toFixed(6)} ${(p.y / imgHeight).toFixed(6)}`)
        .join(" ");
      
      return `${classId} ${normalizedPoints}`;
    }
    
    return "";
  };

  // ===== CANVAS HELPERS =====
  const getCanvasCoordinates = (e: React.MouseEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  // ===== DRAWING HANDLERS =====
  const handleCanvasClick = (e: React.MouseEvent) => {
    if (drawMode === "polygon") {
      const coords = getCanvasCoordinates(e);

      // Double-click หรือคลิกใกล้จุดแรก = ปิด Polygon
      if (polygonPoints.length > 2) {
        const firstPoint = polygonPoints[0];
        const distance = Math.sqrt(
          Math.pow(coords.x - firstPoint.x, 2) + Math.pow(coords.y - firstPoint.y, 2)
        );

        if (distance < 15 || e.detail === 2) {
          finishPolygon();
          return;
        }
      }

      setPolygonPoints([...polygonPoints, coords]);
    }
  };

  const finishPolygon = () => {
    if (polygonPoints.length < 3 || !selectedImageName) return;

    const newId = Date.now().toString();
    const finalName = activeDrawClass || "New Object";

    const newPolygon: PolygonLabel = {
      type: "polygon",
      id: newId,
      name: finalName,
      points: [...polygonPoints],
    };

    setImageFiles((prev) => ({
      ...prev,
      [selectedImageName]: {
        ...prev[selectedImageName],
        labels: [...prev[selectedImageName].labels, newPolygon],
      },
    }));

    setPolygonPoints([]);
    setEditingId(newId);
  };

  const stopDrawing = () => {
    if (drawMode === "bbox" && currentRect && currentRect.width > 5 && currentRect.height > 5) {
      if (selectedImageName) {
        const newId = Date.now().toString();
        const finalName = activeDrawClass || "New Object";
        const newLabel: BboxLabel = { ...currentRect, id: newId, name: finalName };

        setImageFiles((prev) => ({
          ...prev,
          [selectedImageName]: {
            ...prev[selectedImageName],
            labels: [...prev[selectedImageName].labels, newLabel],
          },
        }));
        setEditingId(newId);
      }
    }
    setIsDrawing(false);
    setCurrentRect(null);
  };

  // ===== CANVAS RENDERING =====
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");

    if (!ctx || !batchImageObject || activeTab !== 2) return;

    const currentLabels = selectedImageName ? imageFiles[selectedImageName]?.labels || [] : [];

    canvas!.width = batchImageObject.width;
    canvas!.height = batchImageObject.height;

    ctx.clearRect(0, 0, canvas!.width, canvas!.height);
    ctx.drawImage(batchImageObject, 0, 0);

    // Draw existing labels
    currentLabels.forEach((label) => {
      const strokeColor = getColorFromName(label.name);
      const fillColor = strokeColor.replace("hsl", "hsla").replace(")", ", 0.2)");

      if (label.type === "bbox") {
        ctx.fillStyle = fillColor;
        ctx.fillRect(label.x, label.y, label.width, label.height);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 4;
        ctx.strokeRect(label.x, label.y, label.width, label.height);

        // Label text
        ctx.fillStyle = strokeColor;
        const fontSize = Math.max(16, batchImageObject.width * 0.018);
        ctx.font = `bold ${fontSize}px sans-serif`;
        const txtWidth = ctx.measureText(label.name).width;
        ctx.fillRect(label.x, label.y - fontSize - 10, txtWidth + 20, fontSize + 10);
        ctx.fillStyle = "#fff";
        ctx.fillText(label.name, label.x + 10, label.y - 10);
      } else {
        // Polygon
        if (label.points.length > 0) {
          ctx.beginPath();
          ctx.moveTo(label.points[0].x, label.points[0].y);
          label.points.forEach((p) => ctx.lineTo(p.x, p.y));
          ctx.closePath();

          ctx.fillStyle = fillColor;
          ctx.fill();
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 3;
          ctx.stroke();

          // Label text
          const centerX = label.points.reduce((sum, p) => sum + p.x, 0) / label.points.length;
          const centerY = label.points.reduce((sum, p) => sum + p.y, 0) / label.points.length;

          ctx.fillStyle = strokeColor;
          const fontSize = Math.max(16, batchImageObject.width * 0.018);
          ctx.font = `bold ${fontSize}px sans-serif`;
          const txtWidth = ctx.measureText(label.name).width;
          ctx.fillRect(centerX - txtWidth / 2 - 10, centerY - fontSize - 5, txtWidth + 20, fontSize + 10);
          ctx.fillStyle = "#fff";
          ctx.fillText(label.name, centerX - txtWidth / 2, centerY - 5);
        }
      }
    });

    // Draw current bbox
    if (currentRect && drawMode === "bbox") {
      ctx.setLineDash([8, 8]);
      const tempColor = activeDrawClass ? getColorFromName(activeDrawClass) : "#fff";
      ctx.strokeStyle = tempColor;
      ctx.lineWidth = 2;
      ctx.strokeRect(currentRect.x, currentRect.y, currentRect.width, currentRect.height);
      ctx.setLineDash([]);
    }

    // Draw polygon in progress
    if (polygonPoints.length > 0 && drawMode === "polygon") {
      const tempColor = activeDrawClass ? getColorFromName(activeDrawClass) : greenPrimary;

      // Draw lines
      ctx.beginPath();
      ctx.moveTo(polygonPoints[0].x, polygonPoints[0].y);
      polygonPoints.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.strokeStyle = tempColor;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 8]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw points
      polygonPoints.forEach((p, i) => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = i === 0 ? "#ff0000" : tempColor;
        ctx.fill();
      });
    }
  }, [
    batchImageObject,
    imageFiles,
    selectedImageName,
    currentRect,
    polygonPoints,
    activeDrawClass,
    drawMode,
    activeTab,
  ]);

  // ===== LABEL MANAGEMENT =====
  const updateLabelName = (imgName: string, labelId: string, newName: string) => {
    setImageFiles((prev) => {
      const currentImage = prev[imgName];
      if (!currentImage) return prev;

      return {
        ...prev,
        [imgName]: {
          ...currentImage,
          labels: currentImage.labels.map((label) =>
            label.id === labelId ? { ...label, name: newName } : label
          ),
        },
      };
    });
  };

  const deleteLabel = (imgName: string, labelId: string) => {
    setImageFiles((prev) => ({
      ...prev,
      [imgName]: {
        ...prev[imgName],
        labels: prev[imgName].labels.filter((l) => l.id !== labelId),
      },
    }));
  };

  const navigateImage = (direction: "prev" | "next") => {
    const imageNames = Object.keys(imageFiles);
    const currentIndex = imageNames.findIndex((name) => name === selectedImageName);
    
    if (currentIndex === -1) return;

    let newIndex: number;
    if (direction === "prev") {
      newIndex = currentIndex > 0 ? currentIndex - 1 : imageNames.length - 1;
    } else {
      newIndex = currentIndex < imageNames.length - 1 ? currentIndex + 1 : 0;
    }

    setSelectedImageName(imageNames[newIndex]);
    setPolygonPoints([]); // Clear polygon points when switching images
    setCurrentRect(null);
  };
  
  // ===== STATS =====
  const getTotalLabels = () => {
    return Object.values(imageFiles).reduce((sum, img) => sum + img.labels.length, 0);
  };

  const getLabeledImagesCount = () => {
    return Object.values(imageFiles).filter((img) => img.labels.length > 0).length;
  };

  return (
    <ProtectedRoute isEditor={isEditorMode} requireSystemAdmin={activeTab === 4}>
      <Box sx={{ bgcolor: "background.default" }}>
        {/* Tab 0: Training — unscoped legacy path (no ai-initiative project
            context here), so "Select Dataset" mode has nothing to list;
            zip-upload mode still works fine without a projectKey. */}
        <Box sx={{ display: activeTab === 0 ? "block" : "none" }}>
          <ModelTrainingTab projectKey="" />
        </Box>

        {/* Tab 1: Testing — unscoped legacy path, see Tab 0's comment above */}
        <Box sx={{ display: activeTab === 1 ? "block" : "none" }}>
          <ModelTesting projectKey="" />
        </Box>

        {/* Tab 2: Labeling */}
        <Box sx={{ display: activeTab === 2 ? "block" : "none" }}>
        <Popover
          open={autoLabelPanelOpen}
          anchorEl={autoLabelBtnRef.current}
          onClose={() => setAutoLabelPanelOpen(false)}
          anchorOrigin={{ vertical: "bottom", horizontal: "left" }}
          transformOrigin={{ vertical: "top", horizontal: "left" }}
          PaperProps={{
            sx: { p: 2, width: 320, border: "1px solid", borderColor: "divider", borderRadius: 2 }
          }}
        >
          <Typography variant="subtitle2" fontWeight={700} sx={{ mb: 1.5, fontSize: "0.82rem" }}>
            Select Auto Label Model
          </Typography>

          {autoLabelLoading ? (
            <Stack direction="row" spacing={1} alignItems="center" sx={{ py: 1 }}>
              <CircularProgress size={14} />
              <Typography variant="caption" color="text.secondary">Loading models...</Typography>
            </Stack>
          ) : autoLabelModels.length === 0 ? (
            <Typography variant="caption" color="text.disabled">
              No trained models with best.pt found
            </Typography>
          ) : (
            <Stack spacing={0.8}>
              {autoLabelModels.map((m) => {
                const mapPct = m.mAP5095 !== null ? (m.mAP5095 * 100).toFixed(1) : null;
                const mapColor =
                  m.mAP5095 === null ? theme.palette.text.disabled
                  : m.mAP5095 >= 0.6 ? theme.palette.success.main
                  : m.mAP5095 >= 0.4 ? theme.palette.warning.main
                  : theme.palette.error.main;
                const isSelected = selectedAutoModel?.sessionId === m.sessionId;

                return (
                  <Box
                    key={m.sessionId}
                    onClick={() => setSelectedAutoModel(isSelected ? null : m)}
                    sx={{
                      cursor: "pointer",
                      px: 1.5, py: 1,
                      borderRadius: 1.5,
                      border: "1px solid",
                      borderColor: isSelected ? "primary.main" : "divider",
                      display: "flex", alignItems: "center", gap: 1.5,
                      transition: "all 0.15s",
                      "&:hover": { borderColor: "primary.main", bgcolor: alpha(theme.palette.primary.main, 0.05) },
                    }}
                  >
                    <Box sx={{
                      minWidth: 48, textAlign: "center",
                      px: 0.8, py: 0.3, borderRadius: 1,
                      bgcolor: alpha(mapColor, 0.12),
                    }}>
                      <Typography sx={{ fontSize: "0.78rem", fontWeight: 900, color: mapColor, lineHeight: 1 }}>
                        {mapPct ? `${mapPct}%` : "N/A"}
                      </Typography>
                      <Typography sx={{ fontSize: "0.5rem", color: mapColor, opacity: 0.8 }}>mAP50:95</Typography>
                    </Box>

                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontSize: "0.78rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {m.modelName}
                      </Typography>
                      <Typography sx={{ fontSize: "0.62rem", color: "text.disabled" }}>
                        {m.classes.slice(0, 4).join(", ")}{m.classes.length > 4 ? ` +${m.classes.length - 4}` : ""}
                      </Typography>
                    </Box>

                    {isSelected && <Check size={14} color={theme.palette.secondary.main} />}
                  </Box>
                );
              })}
            </Stack>
          )}

          {/* Confidence slider + action buttons */}
          <Box sx={{ mt: 2, pt: 1.5, borderTop: "1px solid", borderColor: "divider" }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
              <Typography variant="caption" color="text.secondary" sx={{ fontSize: "0.7rem" }}>
                Confidence threshold
              </Typography>
              <Typography variant="caption" fontWeight={700} sx={{ fontSize: "0.72rem" }}>
                {(autoLabelConf * 100).toFixed(0)}%
              </Typography>
            </Stack>
            <Box
              component="input" type="range"
              min={0.1} max={0.9} step={0.05}
              value={autoLabelConf}
              onChange={(e: any) => setAutoLabelConf(Number(e.target.value))}
              style={{ width: "100%", accentColor: theme.palette.primary.main }}
            />

            <Stack direction="row" spacing={1} sx={{ mt: 1.5 }}>
              <Button
                size="small"
                variant="outlined"
                color="error"
                startIcon={<X size={13} />}
                onClick={() => {
                  setSelectedAutoModel(null);
                  setAutoLabelPanelOpen(false);
                }}
                sx={{ flex: 1, fontSize: "0.72rem" }}
              >
                Clear model
              </Button>
              <Button
                size="small"
                variant="contained"
                color="success"
                startIcon={
                  autoLabelRunning
                    ? <CircularProgress size={13} color="inherit" />
                    : <BrainCircuit size={13} />
                }
                disabled={!selectedAutoModel || autoLabelRunning || Object.keys(imageFiles).length === 0}
                onClick={() => {
                  setAutoLabelPanelOpen(false);
                  runAutoLabel();
                }}
                sx={{ flex: 1, fontSize: "0.72rem", fontWeight: 700 }}
              >
                {autoLabelRunning ? `${autoLabelProgress}%` : "Run now"}
              </Button>
            </Stack>
          </Box>
        </Popover>
          <Box sx={{ mb: 4 }}>
            <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 1 }}>
 
              <Box>
                <Typography variant="h5" sx={{ fontWeight: 700 }}>
                  Label images
                </Typography>
                <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
                  Draw bounding boxes or polygons and assign labels to objects
                </Typography>
              </Box>
            </Stack>
          </Box>
          <Paper
            elevation={0}
            sx={{
              p: 2,
              mb: 4,
              borderRadius: 2,
              bgcolor: alpha(theme.palette.info.main, 0.05),
              border: `1px solid ${alpha(theme.palette.info.main, 0.25)}`,
            }}
          >
            <Stack direction="row" spacing={1.5} alignItems="flex-start">
              <Box
                sx={{
                  width: 20,
                  height: 20,
                  minWidth: 20,
                  borderRadius: "50%",
                  bgcolor: "info.main",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  mt: 0.2,
                }}
              >
                <Typography sx={{ fontSize: "0.65rem", fontWeight: 900, color: "#fff", lineHeight: 1 }}>
                  !
                </Typography>
              </Box>
              <Box>
                <Typography
                  variant="caption"
                  sx={{
                    fontWeight: 700,
                    display: "block",
                    mb: 0.75,
                    letterSpacing: "0.04em",
                    textTransform: "uppercase",
                  }}
                >
                  Labeling Guidelines
                </Typography>
                <Typography
                  variant="caption"
                  sx={{ color: "text.secondary", lineHeight: 1.75, display: "block" }}
                >
                  Accurate labeling is the{" "}
                  <Box component="span" sx={{ color: "info.main", fontWeight: 700 }}>
                    foundation of every well-performing model.
                  </Box>{" "}
                  Bounding boxes must tightly enclose the target object — avoid loose,
                  overlapping, or missing annotations, as these directly degrade model
                  accuracy during training.
                </Typography>
                <Divider sx={{ my: 1, borderColor: alpha(theme.palette.info.main, 0.15) }} />
                <Typography
                  variant="caption"
                  sx={{ color: "text.secondary", lineHeight: 1.75, display: "block" }}
                >
                  Each class name must be consistent and clearly defined before labeling
                  begins. Mislabeled or inconsistently named classes cannot be corrected
                  after training without relabeling the entire dataset. The DX-FA team
                  recommends a peer review of labeled data before proceeding to the
                  training stage.
                </Typography>
              </Box>
            </Stack>
          </Paper>
          <Box
            sx={{
              display: "grid",
              gridTemplateColumns: "1fr 400px",
              gap: 2,
              height: "60vh",
            }}
          >
            {/* Center Panel: Canvas */}
            <Paper
              variant="outlined"
              sx={{
                display: "flex",
                flexDirection: "column",
                overflow: "auto",
                height: "100%",
              }}
            >
              {/* Drawing Mode Toggle */}
              <Box sx={{ p: 1.5 }}>
                <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between">
                  {/* Left: Drawing Mode */}
                  <Stack direction="row" spacing={2} alignItems="center">
                    <ToggleButtonGroup
                      value={drawMode}
                      exclusive
                      onChange={(_, val) => {
                        if (val) {
                          setDrawMode(val);
                          setPolygonPoints([]);
                          setCurrentRect(null);
                        }
                      }}
                      size="small"
                      sx={{
                        "& .MuiToggleButton-root": {
                          px: 2,
                          py: 0.5,
                          border: "1px solid rgba(255,255,255,0.2)",
                          "&.Mui-selected": {
                            bgcolor: "primary.main",
                            color: "#fff",
                            "&:hover": {
                              bgcolor: "primary.dark",
                            },
                          },
                        },
                      }}
                    >
                    <ToggleButton value="bbox">
                      <Typography
                        variant="caption"
                        ml={0.5}
                        fontWeight="bold"
                        color="text.primary"
                      >
                        Bbox
                      </Typography>
                    </ToggleButton>
                    <ToggleButton value="polygon">
                      <Typography
                        variant="caption"
                        ml={0.5}
                        fontWeight="bold"
                        color="text.primary"
                      >
                        Polygon
                      </Typography>
                    </ToggleButton>
                    </ToggleButtonGroup>
                    {/* Polygon Controls */}
                    {drawMode === "polygon" && polygonPoints.length > 0 && (
                      <Stack direction="row" spacing={1} sx={{ ml: 2 }}>
                        <Button
                          size="small"
                          variant="outlined"
                          color="error"
                          startIcon={<Undo size={14} />}
                          onClick={() => setPolygonPoints([])}
                          sx={{ minWidth: 100 }}
                        >
                          Cancel
                        </Button>
                        <Button
                          size="small"
                          variant="contained"
                          color="success"
                          startIcon={<Check size={14} />}
                          onClick={finishPolygon}
                          disabled={polygonPoints.length < 3}
                          sx={{ minWidth: 100 }}
                        >
                          Finish
                        </Button>
                      </Stack>
                    )}
                  </Stack>

                  {/* Right: Upload & Export Buttons */}
                  <Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      variant="contained"
                      component="label"
                      startIcon={<FolderOpen size={14} />}
                    >
                      Upload Images
                      <input type="file" hidden multiple onChange={handleBulkImageUpload} accept="image/*" />
                    </Button>
                    <Tooltip title="Import .gt file">
                      <Button startIcon={<FileJson size={16} />} variant="outlined" component="label" size="small" color="success" sx={{ minWidth: 45 }}>
                        <input ref={gtImportRef} type="file" hidden accept=".gt" onChange={handleGTImport} />
                        Load.gt
                      </Button>
                    </Tooltip>
                    <Button
                      variant="outlined"
                      color="warning"
                      size="small"
                      startIcon={<Save size={16} />}
                      onClick={exportGT}
                      //disabled={Object.keys(imageFiles).length === 0}
                      sx={{
                        fontWeight: "bold",
                        borderWidth: 2,
                        "&:hover": {
                          borderWidth: 2,
                          bgcolor: "rgba(255, 152, 0, 0.1)",
                        },
                      }}
                    >
                      Save.gt
                    </Button>
                      <Tooltip title={
                        autoLabelModels.length === 0
                          ? "No trained models available"
                          : selectedAutoModel
                            ? `Model: ${selectedAutoModel.modelName} · mAP ${selectedAutoModel.mAP50 !== null ? (selectedAutoModel.mAP50 * 100).toFixed(1) + "%" : "N/A"}`
                            : "Select a model to auto label"
                      }>
                        <span> {/* span wrapper เพราะ Tooltip ไม่ชอบ disabled button โดยตรง */}
                          <Button
                            variant="outlined"
                            color="secondary"
                            size="small"
                            startIcon={
                              autoLabelRunning
                                ? <CircularProgress size={14} color="inherit" />
                                : <BrainCircuit size={14} />
                            }
                    onClick={() => {
                      setAutoLabelPanelOpen(true);
                    }}
                            disabled={Object.keys(imageFiles).length === 0 || autoLabelRunning || autoLabelModels.length === 0}
                            sx={{
                              fontWeight: "bold",
                              borderWidth: 2,
                              whiteSpace: "nowrap",
                              borderColor: selectedAutoModel ? "secondary.main" : undefined,
                              bgcolor: selectedAutoModel ? "rgba(156,39,176,0.08)" : undefined,
                              "&:hover": { borderWidth: 2 },
                            }}
                            ref={autoLabelBtnRef}
                          >
                            {autoLabelRunning
                              ? `${autoLabelProgress}%`
                              : selectedAutoModel
                                ? `Auto Label`
                                : "Auto Label"
                            }
                          </Button>
                        </span>
                      </Tooltip>
                  </Stack>
                </Stack>
              </Box>

              {/* Canvas Area */}
              <Box sx={{ flex: 1, display: "flex", justifyContent: "center", alignItems: "center", p: 2, position: "relative" }}>
                {!selectedImageName ? (
                  <Typography color="text.disabled">Select image to start labeling</Typography>
                ) : (
                  <>
                    {/* Navigation Arrows */}
                    <IconButton
                      onClick={() => navigateImage("prev")}
                      sx={{
                        position: "absolute",
                        left: 16,
                        top: "50%",
                        transform: "translateY(-50%)",
                        bgcolor: "rgba(0,0,0,0.6)",
                        color: "#fff",
                        "&:hover": {
                          bgcolor: "rgba(0,0,0,0.8)",
                        },
                        zIndex: 10,
                        width: 48,
                        height: 48,
                      }}
                    >
                      <Box component="svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                        <path d="M15 18l-6-6 6-6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                      </Box>
                    </IconButton>

                    <IconButton
                      onClick={() => navigateImage("next")}
                      sx={{
                        position: "absolute",
                        right: 16,
                        top: "50%",
                        transform: "translateY(-50%)",
                        bgcolor: "rgba(0,0,0,0.6)",
                        color: "#fff",
                        "&:hover": {
                          bgcolor: "rgba(0,0,0,0.8)",
                        },
                        zIndex: 10,
                        width: 48,
                        height: 48,
                      }}
                    >
                      <Box component="svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                        <path d="M9 18l6-6-6-6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                      </Box>
                    </IconButton>

                    {/* Image Counter */}
                    <Box
                      sx={{
                        position: "absolute",
                        top: 16,
                        left: "50%",
                        transform: "translateX(-50%)",
                        bgcolor: "rgba(0,0,0,0.7)",
                        color: "#fff",
                        px: 2,
                        py: 0.5,
                        borderRadius: 1,
                        fontSize: "0.875rem",
                        fontWeight: "bold",
                        zIndex: 10,
                      }}
                    >
                      {Object.keys(imageFiles).findIndex((n) => n === selectedImageName) + 1} / {Object.keys(imageFiles).length}
                    </Box>

                    <canvas
                      ref={canvasRef}
                      onClick={handleCanvasClick}
                      onMouseDown={(e) => {
                        if (drawMode === "bbox") {
                          setIsDrawing(true);
                          setStartPos(getCanvasCoordinates(e));
                        }
                      }}
                      onMouseMove={(e) => {
                        if (!isDrawing || drawMode !== "bbox") return;
                        const coords = getCanvasCoordinates(e);
                        setCurrentRect({
                          type: "bbox",
                          id: "temp",
                          name: activeDrawClass || "New Object",
                          x: Math.min(coords.x, startPos.x),
                          y: Math.min(coords.y, startPos.y),
                          width: Math.abs(coords.x - startPos.x),
                          height: Math.abs(coords.y - startPos.y),
                        });
                      }}
                      onMouseUp={stopDrawing}
                      style={{ cursor: drawMode === "polygon" ? "pointer" : "crosshair", maxWidth: "100%" }}
                    />
                  </>
                )}
              </Box>
            </Paper>

            {/* Right Panel: Labels */}
            <Paper variant="outlined" sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
              <Box sx={{ p: 2, bgcolor: "action.hover" }}>
                <Typography variant="subtitle2" fontWeight="bold">
                  OBJECT LABELS
                </Typography>
              </Box>
              <Divider />

              {/* Class Selection */}
              {allLabelClasses.length > 0 && (
                <Box sx={{ p: 1.5, borderBottom: "1px solid #333" }}>
                  <Typography variant="caption" color="text.secondary" gutterBottom display="block">
                    QUICK SELECT CLASS:
                  </Typography>
                  <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                    {allLabelClasses.map((cls) => {
                      const isSelectedForNext = activeDrawClass === cls;
                      const isSelectedForCurrent =
                        editingId &&
                        imageFiles[selectedImageName!]?.labels.find((l) => l.id === editingId)?.name === cls;
                      const isActive = isSelectedForNext || isSelectedForCurrent;

                      return (
                          <Chip
                            key={cls}
                            label={cls}
                            size="small"
                            onClick={() => {
                              if (selectedImageName && editingId) {
                                updateLabelName(selectedImageName, editingId, cls);
                              } else {
                                setActiveDrawClass(activeDrawClass === cls ? null : cls);
                              }
                            }}
                            sx={(theme) => {
                              const activeColor = getColorFromName(cls);

                              return {
                                bgcolor: isActive
                                  ? activeColor
                                  : theme.palette.action.hover,

                                color: isActive
                                  ? theme.palette.getContrastText(activeColor)
                                  : theme.palette.text.primary,

                                fontSize: "0.7rem",
                                mb: 0.5,
                                border: isActive
                                  ? `2px solid ${activeColor}`
                                  : `1px solid ${theme.palette.divider}`,

                                fontWeight: isActive ? "bold" : "normal",
                                cursor: "pointer",

                                "&:hover": {
                                  bgcolor: isActive
                                    ? activeColor
                                    : theme.palette.action.selected,
                                },
                              };
                            }}
                          />
                      );
                    })}
                  </Stack>
                </Box>
              )}

              {/* Label List */}
              <Box sx={{ p: 2, flex: 1, overflowY: "auto" }}>
                {selectedImageName &&
                  imageFiles[selectedImageName]?.labels.map((l) => (
                    <Paper key={l.id} variant="outlined" sx={{ p: 1.5, mb: 1 }}>
                      <Stack direction="row" alignItems="center" spacing={1}>
                        <Chip
                          label={l.type === "bbox" ? "BOX" : "POLY"}
                          size="small"
                          sx={{
                            fontSize: "0.6rem",
                            height: 20,
                            bgcolor: l.type === "bbox" ? "primary.main" : "secondary.main",
                          }}
                        />
                        {editingId === l.id ? (
                          <TextField
                            fullWidth
                            size="small"
                            variant="standard"
                            autoFocus
                            value={l.name}
                            onChange={(e) => updateLabelName(selectedImageName, l.id, e.target.value)}
                            onBlur={() => setEditingId(null)}
                            onKeyDown={(e) => e.key === "Enter" && setEditingId(null)}
                          />
                        ) : (
                          <Typography
                            variant="body2"
                            sx={{
                              flex: 1,
                              fontWeight: "bold",
                              cursor: "pointer",
                            }}
                            onClick={() => setEditingId(l.id)}
                          >
                            {l.name}
                          </Typography>
                        )}
                        <IconButton size="small" color="error" onClick={() => deleteLabel(selectedImageName, l.id)}>
                          <Trash2 size={14} />
                        </IconButton>
                      </Stack>
                    </Paper>
                  ))}
              </Box>

              {/* Export Section */}
              <Divider />
              <Box
                  sx={{
                    mt: 2,
                    p: 1.5,
                    bgcolor: "rgba(0,230,118,0.1)",
                    borderRadius: 1,
                  }}
                >
                  <Stack spacing={0.5}>
                    <Typography variant="caption" color="text.secondary">
                      Total Images: <strong>{Object.keys(imageFiles).length}</strong>
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Labeled: <strong style={{ color: greenPrimary }}>{getLabeledImagesCount()}</strong>
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Total Objects: <strong>{getTotalLabels()}</strong>
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Classes: <strong>{allLabelClasses.length}</strong>
                    </Typography>
                  </Stack>
                </Box>
                <Box sx={{ p: 2, bgcolor: "rgba(0,230,118,0.05)" }}>
  <Typography variant="caption" fontWeight="bold" gutterBottom display="block" sx={{ mb: 1 }}>
    EXPORT YOLO DATASET
  </Typography>
  
  <Stack spacing={1}>
    <Button
      fullWidth
      variant="contained"
      color="success"
      size="small"
      startIcon={isExporting ? <CircularProgress size={16} color="inherit" /> : <Download size={16} />}
      onClick={exportYOLO}
      disabled={Object.keys(imageFiles).length === 0 || isExporting}
      sx={{
        fontWeight: "bold",
        "&:disabled": {
          bgcolor: "action.disabledBackground",
        }
      }}
    >
      {isExporting 
        ? `Exporting ${exportProgress}%` 
        : "Export YOLO Dataset"}
    </Button>

    {isExporting && (
      <>
        <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <LinearProgress 
            variant="determinate" 
            value={exportProgress} 
            sx={{ 
              flex: 1,
              height: 8,
              borderRadius: 1,
              bgcolor: "rgba(0,230,118,0.1)",
              "& .MuiLinearProgress-bar": {
                bgcolor: "success.main",
                borderRadius: 1,
              }
            }}
          />
          <Typography variant="body2" color="text.secondary" fontWeight="bold" sx={{ minWidth: 45 }}>
            {exportProgress}%
          </Typography>
        </Box>

        <Typography variant="caption" color="text.secondary" display="block" sx={{ fontStyle: "italic" }}>
          {exportStatus}
        </Typography>

        <Alert severity="info" sx={{ py: 0.5, fontSize: "0.7rem" }}>
          {exportProgress < 100 
            ? `Processing ${Math.round(exportProgress * Object.keys(imageFiles).length / 100)} / ${Object.keys(imageFiles).length} images...`
            : "Finalizing dataset..."
          }
        </Alert>
      </>
    )}

    {!isExporting && (
      <Alert severity="info" sx={{ py: 0.5, fontSize: "0.7rem" }}>
        Format: YOLO 26s compatible<br/>
        Bbox: 5 values | Polygon: segmentation points<br/>
        Split: 70% train / 20% valid / 10% test
        {Object.keys(imageFiles).length > 500 && (
          <><br/>Large dataset may take 2-3 minutes</>
        )}
      </Alert>
    )}
  </Stack>
</Box>
            </Paper>
          </Box>
        </Box>

        {/* Tab 3: Scada Mapping */}
        <Box sx={{ display: activeTab === 3 ? "block" : "none" }}>
        <ScadaAiMapping onViewChange={(isEditor) => {
          setIsEditorMode(isEditor);
        }} />
        </Box>
      </Box>
      <Box sx={{ display: activeTab === 4 ? "block" : "none" }}>
          <FatoryMapping />
        </Box>
        {/* ====== Help FAB Button ====== */}
  <Tooltip title="Document for EdgeVision AI Platform" placement="left" arrow>
    <Fab
      onClick={() => setHelpOpen(true)}
      sx={{
        position: "fixed",
        bottom: 32,
        right: 32,
        bgcolor: "rgba(255,255,255,0.15)",
        color: "text.secondary",
        width: 46,
        height: 46,
        backdropFilter: "blur(8px)",
        border: "1px solid rgba(255,255,255,0.2)",
        boxShadow: "0 2px 12px rgba(0,0,0,0.15)",
        "&:hover": {
          bgcolor: "rgba(255,255,255,0.28)",
          transform: "scale(1.08)",
          boxShadow: "0 4px 16px rgba(0,0,0,0.2)",
        },
        transition: "all 0.2s ease",
        zIndex: 1300,
      }}
    >
      <Typography fontWeight={700} fontSize="1.1rem" sx={{ opacity: 0.7 }}>?</Typography>
    </Fab>
  </Tooltip>

    {/* ====== PDF Document Dialog ====== */}
    <Dialog
      open={helpOpen}
      onClose={() => setHelpOpen(false)}
      maxWidth="lg"
      fullWidth
      PaperProps={{
        sx: {
          height: "100vh",
          borderRadius: 3,
        },
      }}
    >
      <DialogTitle>
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Typography fontWeight={700} variant="h6">
            Documentation for EdgeVision AI Platform
          </Typography>
          <IconButton onClick={() => setHelpOpen(false)} size="small">
            <X size={20} />
          </IconButton>
        </Stack>
      </DialogTitle>
      <Divider />
      <DialogContent sx={{ p: 0, overflow: "hidden" }}>
        <iframe
          src="/Document%20For%20EdgeVision%20AI%20Platform.pdf"
          width="100%"
          height="100%"
          style={{ border: "none", display: "block" }}
          title="Documentation"
        />
      </DialogContent>
    </Dialog>
    </ProtectedRoute>
  );
};

export default VisionLabSystem;
