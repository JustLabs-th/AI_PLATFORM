"use client";

import React, {
  useState, useEffect, useCallback, useRef, useMemo,
} from "react";
import {
  Box, Typography, Button, Stack, CircularProgress,
  IconButton, LinearProgress,
} from "@mui/material";
import {
  ArrowBack, Download, FolderOff, ChevronLeft, ChevronRight,
} from "@mui/icons-material";
import Loader from "@/components/loader";
import { useAlertDialog } from "@/components/AlertDialog";
// ──────────────────────────────────────────────────────────────
// Constants
// ──────────────────────────────────────────────────────────────
const COLS      = 5;
const ROWS_PAGE = 6;          
const PER_PAGE  = COLS * ROWS_PAGE;

// ──────────────────────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────────────────────
interface ServiceAiSource {
  nodeId: string;
  ip: string;
  modelName: string;
}

interface RemoteImage {
  proxyUrl:   string;
  filename:   string;
  cameraName: string;
  serviceIp:  string;
  modelName:  string;
}

export interface ImagesGalleryPageProps {
  projectFilename: string;
  onBack: () => void;
}

// ──────────────────────────────────────────────────────────────
// Proxy helper
// ──────────────────────────────────────────────────────────────
function pxUrl(ip: string, path: string) {
  return `/api/service-proxy?ip=${encodeURIComponent(ip)}&path=${encodeURIComponent(path)}`;
}

// ──────────────────────────────────────────────────────────────
// Data fetchers
// ──────────────────────────────────────────────────────────────
async function loadServiceAiNodes(projectFilename: string): Promise<ServiceAiSource[]> {
  const name = projectFilename.replace(".json", "");
  const res  = await fetch(`/api/scada-load?name=${encodeURIComponent(name)}`);
  if (!res.ok) throw new Error("Cannot load project");
  const data = await res.json();
  return (data.nodes as any[])
    .filter((n) => n.type === "serviceAi" && n.data?.ipAddress)
    .map((n) => ({
      nodeId:    n.id,
      ip:        n.data.ipAddress as string,
      modelName: (n.data.modelName as string) || "AI Service",
    }));
}

async function listCameraFolders(ip: string): Promise<string[]> {
  try {
    const res = await fetch(pxUrl(ip, "/view_images"), { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return [];
    const html = await res.text();
    return [...html.matchAll(/href="\/view_images\/([^"?#]+)"/g)].map((m) => m[1]);
  } catch { return []; }
}

async function listImagesInFolder(ip: string, camera: string): Promise<string[]> {
  try {
    const res = await fetch(pxUrl(ip, `/view_images/${encodeURIComponent(camera)}`), {
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return [];
    const html = await res.text();
    return [...html.matchAll(/src="\/images\/[^/]+\/([^"]+\.(?:jpg|jpeg|png))"/gi)].map((m) => m[1]);
  } catch { return []; }
}

// ──────────────────────────────────────────────────────────────
// Image Card (lazy load via IntersectionObserver)
// ──────────────────────────────────────────────────────────────
const ImageCard: React.FC<{
  img: RemoteImage;
  onClick: () => void;
  onDownload: () => void;
}> = ({ img, onClick, onDownload }) => {
  const [loaded,  setLoaded]  = useState(false);
  const [error,   setError]   = useState(false);
  const [visible, setVisible] = useState(false);
  const [hover,   setHover]   = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // reset เมื่อเปลี่ยน src (เปลี่ยนหน้า)
  useEffect(() => { setLoaded(false); setError(false); setVisible(false); }, [img.proxyUrl]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) { setVisible(true); obs.disconnect(); } },
      { rootMargin: "200px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [img.proxyUrl]);

  return (
    <Box
      ref={ref}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={onClick}
      sx={{
        position:  "relative",
        flexBasis: `calc(${100 / COLS}% - ${((COLS - 1) * 8) / COLS}px)`,
        aspectRatio: "16 / 9",
        bgcolor:   "#1a1a1a",
        borderRadius: "1px",
        overflow:  "hidden",
        cursor:    "pointer",
        flexShrink: 0,
        transition: "border-color 0.15s",
        "&:hover": { borderColor: "#555" },
      }}
    >
      {/* Skeleton */}
      {!loaded && !error && (
        <Box sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          {visible
            ? <CircularProgress size={16} sx={{ color: "#2a2a2a" }} />
            : <Box sx={{ width: "100%", height: "100%", bgcolor: "#1e1e1e" }} />
          }
        </Box>
      )}

      {/* Error */}
      {error && (
        <Box sx={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          <FolderOff sx={{ fontSize: 18, color: "#2a2a2a" }} />
        </Box>
      )}

      {/* Image */}
      {visible && (
        <img
          src={img.proxyUrl}
          alt={img.filename}
          onLoad={() => setLoaded(true)}
          onError={() => setError(true)}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: error ? "none" : "block" }}
        />
      )}

      {/* Hover overlay */}
      {hover && loaded && (
        <Box
          sx={{ position: "absolute", inset: 0, bgcolor: "rgba(0,0,0,0.6)", display: "flex", flexDirection: "column", justifyContent: "flex-end", px: 0.75, py: 0.75 }}
          onClick={(e) => e.stopPropagation()}
        >
          <Typography sx={{ fontSize: "8px", color: "#aaa", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", mb: 0.4 }}>
            {img.filename}
          </Typography>
          <Stack direction="row" gap={0.5}>
            <Button size="small" onClick={(e) => { e.stopPropagation(); onClick(); }}
              sx={{ fontSize: "9px", py: 0.1, px: 0.8, minWidth: 0, bgcolor: "#222", color: "#ccc", "&:hover": { bgcolor: "#333" } }}>
              View
            </Button>
            <Button size="small" startIcon={<Download sx={{ fontSize: "10px !important" }} />}
              onClick={(e) => { e.stopPropagation(); onDownload(); }}
              sx={{ fontSize: "9px", py: 0.1, px: 0.8, minWidth: 0, bgcolor: "#1976d2", color: "#fff", "&:hover": { bgcolor: "#1565c0" } }}>
              Save
            </Button>
          </Stack>
        </Box>
      )}
    </Box>
  );
};

// ──────────────────────────────────────────────────────────────
// Lightbox
// ──────────────────────────────────────────────────────────────
const Lightbox: React.FC<{
  img:      RemoteImage | null;
  index:    number;
  total:    number;
  hasPrev:  boolean;
  hasNext:  boolean;
  onClose:  () => void;
  onPrev:   () => void;
  onNext:   () => void;
  onDownload: () => void;
}> = ({ img, index, total, hasPrev, hasNext, onClose, onPrev, onNext, onDownload }) => {
  useEffect(() => {
    if (!img) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape")     onClose();
      if (e.key === "ArrowLeft")  onPrev();
      if (e.key === "ArrowRight") onNext();
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [img, onClose, onPrev, onNext]);

  if (!img) return null;

  return (
    <Box
      sx={{ position: "fixed", inset: 0, zIndex: 9999, bgcolor: "rgba(0,0,0,0.96)", display: "flex", alignItems: "center", justifyContent: "center" }}
      onClick={onClose}
    >
      {/* Prev */}
      <IconButton onClick={(e) => { e.stopPropagation(); onPrev(); }} disabled={!hasPrev}
        sx={{ position: "absolute", left: 12, color: hasPrev ? "#fff" : "#333", bgcolor: "rgba(255,255,255,0.06)", "&:hover": { bgcolor: "rgba(255,255,255,0.12)" } }}>
        <ChevronLeft sx={{ fontSize: 32 }} />
      </IconButton>

      {/* Image */}
      <Box onClick={(e) => e.stopPropagation()}
        sx={{ maxWidth: "88vw", maxHeight: "88vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <img src={img.proxyUrl} alt={img.filename}
          style={{ display: "block", maxWidth: "88vw", maxHeight: "88vh", objectFit: "contain" }} />
      </Box>

      {/* Next */}
      <IconButton onClick={(e) => { e.stopPropagation(); onNext(); }} disabled={!hasNext}
        sx={{ position: "absolute", right: 12, color: hasNext ? "#fff" : "#333", bgcolor: "rgba(255,255,255,0.06)", "&:hover": { bgcolor: "rgba(255,255,255,0.12)" } }}>
        <ChevronRight sx={{ fontSize: 32 }} />
      </IconButton>

      {/* Top-right actions */}
      <Stack direction="row" gap={1} sx={{ position: "absolute", top: 12, right: 16 }}
        onClick={(e) => e.stopPropagation()}>
        <Button size="small" variant="contained" startIcon={<Download sx={{ fontSize: 13 }} />}
          onClick={onDownload}
          sx={{ fontSize: "11px", bgcolor: "#1976d2", "&:hover": { bgcolor: "#1565c0" } }}>
          Download
        </Button>
        <IconButton size="small" onClick={onClose} sx={{ color: "#666", "&:hover": { color: "#fff" } }}>
          <Typography sx={{ fontSize: "16px", lineHeight: 1 }}>✕</Typography>
        </IconButton>
      </Stack>

      {/* Bottom info */}
      <Box sx={{ position: "absolute", bottom: 12, left: 0, right: 0, textAlign: "center", pointerEvents: "none" }}>
        <Typography sx={{ fontSize: "11px", color: "#555" }}>
          {img.serviceIp} · {img.cameraName} · {img.filename}
        </Typography>
        <Typography sx={{ fontSize: "10px", color: "#3a3a3a", mt: 0.3 }}>
          {index + 1} / {total} &nbsp;·&nbsp; ← → navigate &nbsp;·&nbsp; Esc close
        </Typography>
      </Box>
    </Box>
  );
};

// ──────────────────────────────────────────────────────────────
// Pagination
// ──────────────────────────────────────────────────────────────
const Pagination: React.FC<{
  page:       number;
  totalPages: number;
  onChange:   (p: number) => void;
}> = ({ page, totalPages, onChange }) => {
  if (totalPages <= 1) return null;

  const pages: (number | "...")[] = [];
  if (totalPages <= 7) {
    for (let i = 0; i < totalPages; i++) pages.push(i);
  } else {
    pages.push(0);
    if (page > 2)              pages.push("...");
    for (let i = Math.max(1, page - 1); i <= Math.min(totalPages - 2, page + 1); i++) pages.push(i);
    if (page < totalPages - 3) pages.push("...");
    pages.push(totalPages - 1);
  }

    const btnSx = (active: boolean) => ({
    minWidth: 32,
    height: 32,
    px: 0,
    fontSize: "12px",
    borderRadius: "4px",
    bgcolor: active ? "primary.main" : "transparent",
    color: active ? "primary.contrastText" : "text.secondary",
    fontWeight: active ? 700 : 400,
    "&:hover": {
        bgcolor: active ? "primary.dark" : "rgba(255,255,255,0.06)",
    },
    });

  return (
     <Stack direction="row" alignItems="center" justifyContent="flex-end" gap={0.5} sx={{ py: 1.5, px: 2 }}>
      <IconButton size="small" disabled={page === 0} onClick={() => onChange(page - 1)}
        sx={{ color: page === 0 ? "action.disabled" : "text.secondary" }}>
        <ChevronLeft sx={{ fontSize: 18 }} />
      </IconButton>

      {pages.map((p, i) =>
        p === "..." ? (
          <Typography key={`dot-${i}`} sx={{ fontSize: "12px", color: "text.disabled", px: 0.5 }}>…</Typography>
        ) : (
          <Button key={p} size="small" onClick={() => onChange(p as number)} sx={btnSx(page === p)}>
            {(p as number) + 1}
          </Button>
        )
      )}

      <IconButton size="small" disabled={page === totalPages - 1} onClick={() => onChange(page + 1)}
        sx={{ color: page === totalPages - 1 ? "action.disabled" : "text.secondary" }}>
        <ChevronRight sx={{ fontSize: 18 }} />
      </IconButton>
    </Stack>
  );
};

// ──────────────────────────────────────────────────────────────
// Main Page
// ──────────────────────────────────────────────────────────────
export const ImagesGalleryPage: React.FC<ImagesGalleryPageProps> = ({
  projectFilename,
  onBack,
}) => {
  const [sources,          setSources]          = useState<ServiceAiSource[]>([]);
  const [images,           setImages]           = useState<RemoteImage[]>([]);
  const [scanning,         setScanning]         = useState(false);
  const [scanStatus,       setScanStatus]       = useState("");
  const [lightboxIdx,      setLightboxIdx]      = useState<number | null>(null);
  const [page,             setPage]             = useState(0);
  const mountedRef = useRef(true);
  const gridRef    = useRef<HTMLDivElement>(null);
  const [zipping, setZipping] = useState(false);
  const { showAlert, dialog: alertDialogEl } = useAlertDialog();
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);

  // ── Scan ──
  const scan = useCallback(async () => {
    if (!projectFilename) return;
    setScanning(true);
    setImages([]);
    setSources([]);
    setPage(0);
    setScanStatus("Loading project...");

    try {
      const aiNodes = await loadServiceAiNodes(projectFilename);
      if (!mountedRef.current) return;
      setSources(aiNodes);

      const collected: RemoteImage[] = [];

      for (const src of aiNodes) {
        setScanStatus(`Scanning ${src.ip}...`);
        const folders = await listCameraFolders(src.ip);

        for (const cam of folders) {
          setScanStatus(`${src.ip} / ${cam}`);
          const files = await listImagesInFolder(src.ip, cam);
          for (const filename of files) {
            collected.push({
              proxyUrl:   pxUrl(src.ip, `/images/${encodeURIComponent(cam)}/${encodeURIComponent(filename)}`),
              filename,
              cameraName: cam,
              serviceIp:  src.ip,
              modelName:  src.modelName,
            });
          }
          if (mountedRef.current) setImages([...collected]);
        }
      }

      setScanStatus(`Done — ${collected.length} images`);
    } catch (e) {
      console.error("[ImagesGalleryPage]", e);
      setScanStatus("Error scanning services");
    } finally {
      if (mountedRef.current) setScanning(false);
    }
  }, [projectFilename]);

  useEffect(() => { scan(); }, [scan]);

  // ── Pagination ──
  const totalPages = Math.max(1, Math.ceil(images.length / PER_PAGE));

  // ถ้า images เพิ่มระหว่าง scan และหน้าปัจจุบัน out of range → ปรับ
  useEffect(() => {
    if (page >= totalPages) setPage(Math.max(0, totalPages - 1));
  }, [images.length, totalPages]);

  const pageImages = useMemo(
    () => images.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE),
    [images, page]
  );

  const handlePageChange = (p: number) => {
    setPage(p);
    gridRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  // ── Download ──
  const downloadOne = async (img: RemoteImage) => {
    try {
      const res  = await fetch(img.proxyUrl);
      if (!res.ok) return;
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement("a");
      a.href     = url;
      a.download = `${img.serviceIp}_${img.cameraName}_${img.filename}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {}
  };

    const handleDownloadAll = async () => {
    if (!images.length || zipping) return;
    setZipping(true);
    try {
        const byIp: Record<string, Set<string>> = {};
        images.forEach((img) => {
        if (!byIp[img.serviceIp]) byIp[img.serviceIp] = new Set();
        byIp[img.serviceIp].add(img.cameraName);
        });
        const sources = Object.entries(byIp).map(([ip, cams]) => ({
        ip, cameras: [...cams],
        }));

        const res = await fetch(
        `/api/zip-all-cameras?sources=${encodeURIComponent(JSON.stringify(sources))}`
        );

        if (!res.ok) {
        const err = await res.json();
        await showAlert(err.error || "Download failed");
        return;
        }

        const blob = await res.blob();
        const url  = URL.createObjectURL(blob);
        const a    = document.createElement("a");
        a.href     = url;
        a.download = `all_cameras_${Date.now()}.zip`;
        a.click();
        URL.revokeObjectURL(url);
    } catch (e) {
        await showAlert("Download failed — check console");
        console.error(e);
    } finally {
        setZipping(false);
    }
    };


  // ── Lightbox ──
  const lightboxImg = lightboxIdx !== null ? images[lightboxIdx] : null;
  const goLightbox  = (delta: number) => {
    if (lightboxIdx === null) return;
    const next = lightboxIdx + delta;
    if (next >= 0 && next < images.length) setLightboxIdx(next);
  };


  // filler cells เพื่อ left-align แถวสุดท้าย
  const fillerCount = pageImages.length > 0 ? (COLS - (pageImages.length % COLS)) % COLS : 0;

  return (
    <Box sx={{ width: "100%", height: "100%", display: "flex", flexDirection: "column" }}>
    {scanning && (<Loader/>)} 
      {/* ──── Top Bar ──── */}
      <Box sx={{ px: 2, py: 1.5, display: "flex", alignItems: "center", gap: 1.5, flexWrap: "wrap", borderColor: "divider" }}>
        <IconButton onClick={onBack} size="small">
          <ArrowBack sx={{ fontSize: 20 }} />
        </IconButton>

        <Box>
          <Typography variant="h6" sx={{ fontWeight: 700, color: "text.primary" }}>
            {projectFilename.replace(".json", "").replace(/_/g, " ")}
          </Typography>
          <Typography sx={{ fontSize: "11px", color: "text.secondary" }}>
            {scanning
              ? scanStatus
              : `${images.length} images · page ${page + 1} / ${totalPages}`}
          </Typography>
        </Box>

        <Box sx={{ flex: 1 }} />

        <Button
        variant="contained"
        startIcon={zipping ? <CircularProgress size={14} color="inherit" /> : <Download sx={{ fontSize: 14 }} />}
        disabled={images.length === 0 || zipping}
        onClick={handleDownloadAll}
        >
        {zipping ? "Preparing ZIP..." : `Download All ZIP (${images.length})`}
        </Button>
      </Box>

      {/* ──── Grid (scrollable) ──── */}
      <Box
        ref={gridRef}
        sx={{
          flex: 1, overflowY: "auto", p: 2,
          "&::-webkit-scrollbar": { width: "5px" },
          "&::-webkit-scrollbar-thumb": { bgcolor: "divider", borderRadius: "3px" },
        }}
      >

        {/* Empty state */}
        {!scanning && images.length === 0 && (
          <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "60%", gap: 1.5 }}>
            <FolderOff sx={{ fontSize: 44, color: "text.disabled" }} />
            <Typography sx={{ fontSize: "13px", color: "text.disabled" }}>
              {sources.length === 0
                ? "No AI Service nodes found in this project"
                : "No captured images found"}
            </Typography>
          </Box>
        )}

        {/* Grid */}
        {pageImages.length > 0 && (
          <>

            {/* 5-column flex grid */}
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
              {pageImages.map((img, localIdx) => {
                const globalIdx = page * PER_PAGE + localIdx;
                return (
                  <ImageCard
                    key={`${img.serviceIp}-${img.cameraName}-${img.filename}`}
                    img={img}
                    onClick={() => setLightboxIdx(globalIdx)}
                    onDownload={() => downloadOne(img)}
                  />
                );
              })}

              {/* Filler cells เพื่อ justify ซ้ายในแถวสุดท้าย */}
              {Array.from({ length: fillerCount }).map((_, i) => (
                <Box key={`filler-${i}`}
                  sx={{ flexBasis: `calc(${100 / COLS}% - ${((COLS - 1) * 8) / COLS}px)`, flexShrink: 0 }} />
              ))}
            </Box>
          </>
        )}
      </Box>

      {/* ──── Pagination ──── */}
      <Box sx={{ borderColor: "divider" }}>
        <Pagination page={page} totalPages={totalPages} onChange={handlePageChange} />
      </Box>

      {/* ──── Lightbox ──── */}
      <Lightbox
        img={lightboxImg}
        index={lightboxIdx ?? 0}
        total={images.length}
        hasPrev={lightboxIdx !== null && lightboxIdx > 0}
        hasNext={lightboxIdx !== null && lightboxIdx < images.length - 1}
        onClose={() => setLightboxIdx(null)}
        onPrev={() => goLightbox(-1)}
        onNext={() => goLightbox(1)}
        onDownload={() => lightboxImg && downloadOne(lightboxImg)}
      />
      {alertDialogEl}
    </Box>
  );
};