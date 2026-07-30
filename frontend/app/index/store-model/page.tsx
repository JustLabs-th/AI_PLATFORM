'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  useMediaQuery, useTheme, Theme,
  Typography, Box, Grid, Card, CardContent, CardActionArea,
  Chip, IconButton, Alert, Skeleton, Button, Divider,
  alpha, CircularProgress, Collapse, LinearProgress, TextField,
} from '@mui/material';
import {
  ArrowBackIos as ArrowBackIcon,
  Download as DownloadIcon,
  Refresh as RefreshIcon,
  FolderOpen as FolderIcon,
  CheckCircle as CheckIcon,
  Warning as WarningIcon,
  Info as InfoIcon,
  PhotoLibrary as PhotoLibraryIcon,
  Label as LabelIcon,
  Close as CloseIcon,
  ZoomIn as ZoomInIcon,
  NavigateBefore as PrevIcon,
  NavigateNext as NextIcon,
  Dataset as DatasetIcon,
  ExpandMore as ExpandMoreIcon,
  ExpandLess as ExpandLessIcon,
  HelpOutline as HelpIcon,
  HourglassTop as HourglassIcon,
  Edit as EditIcon,
  Check as CheckSmallIcon,
} from '@mui/icons-material';
import Loader from '@/components/loader';
import {
  DeleteOutline as DeleteOutlineIcon,
  DeleteForever as DeleteForeverIcon,
} from '@mui/icons-material';
import { Tooltip } from '@mui/material';
import { GpuSvg } from "@/components/svg/gpu"
import { showSnackbar } from "@/components/snackbar";
// ─────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────
const SERVER_BASE = process.env.NEXT_PUBLIC_API_URL ?? 'http://192.168.89.15:8000';

// ─────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────
interface FileNode {
  name: string; path: string; type: 'file' | 'directory';
  size?: number; children?: FileNode[];
}
interface FinalMetrics {
  precision: number; recall: number;
  mAP50: number; mAP5095: number;
  box_loss: number; cls_loss: number; dfl_loss: number;
}
interface TrainArgs {
  epochs?: number; imgsz?: number; batch?: number;
  optimizer?: string; device?: string; lr0?: number;
  patience?: number; data?: string;
}
interface ArtifactImage {
  name: string; url: string;
  category: 'detection' | 'curve' | 'matrix' | 'other';
}
interface SessionInfo {
  sessionId: string;
  modelName: string;
  classes: string[];
  numClasses: number;
  args: TrainArgs;
  hasResults: boolean;
  finalMetrics: FinalMetrics | null;
  splitCounts: { train: number; valid: number; test: number };
  artifactImages: ArtifactImage[];
  modelSizeKb: number | null;
  hasBestPt: boolean;
  createdAt: number;
  hasDataset: boolean;
  process: string | null;
  project: string | null;
}
interface ModelSession {
  sessionId: string;
  folderPath: string;
  hasBestPt: boolean;
  hasResultsFile: boolean;
  info?: SessionInfo;
  loadError?: boolean;
}
interface ServerStatus {
  active_sessions: number;
  device: string;
  gpu_name?: string;
}

// ─────────────────────────────────────────────
// API
// ─────────────────────────────────────────────
async function apiFetchTree(rootPath: string): Promise<FileNode | null> {
  try {
    const r = await fetch(`${SERVER_BASE}/api/files/tree?root_path=${encodeURIComponent(rootPath)}`);
    return r.ok ? r.json() : null;
  } catch { return null; }
}

async function apiDeleteSession(sessionId: string): Promise<boolean> {
  try {
    const r = await fetch(`${SERVER_BASE}/api/session/${sessionId}`, { method: 'DELETE' });
    return r.ok;
  } catch { return false; }
}

// Best-effort — there's no confirmed rename endpoint on the training backend
// (only GET .../info and DELETE .../:id exist today). Returns false on any
// failure (404/network/etc.) so the UI can show a clear "not supported" message
// instead of silently pretending the rename worked.
async function apiRenameSession(sessionId: string, modelName: string): Promise<boolean> {
  try {
    const r = await fetch(`${SERVER_BASE}/api/session/${sessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model_name: modelName }),
    });
    return r.ok;
  } catch { return false; }
}

async function apiFetchSessionInfo(sessionId: string): Promise<SessionInfo | null> {
  try {
    const r = await fetch(`${SERVER_BASE}/api/session/${sessionId}/info`);
    if (!r.ok) return null;
    const d = await r.json();
    return {
      sessionId,
      modelName:      d.model_name     ?? `session_${sessionId}`,
      classes:        d.classes        ?? [],
      numClasses:     d.num_classes    ?? 0,
      args:           d.args           ?? {},
      hasResults:     d.has_results    ?? false,
      finalMetrics:   d.final_metrics && Object.keys(d.final_metrics).length > 0
                        ? d.final_metrics : null,
      splitCounts:    d.split_counts   ?? { train: 0, valid: 0, test: 0 },
      artifactImages: d.artifact_images ?? [],
      modelSizeKb:    d.model_size_kb  ?? null,
      hasBestPt:      d.has_best_pt    ?? false,
      createdAt:      d.created_at     ?? 0,
      hasDataset:     d.has_dataset    ?? false,
      // Best-effort: the training backend may or may not persist/return this yet
      // (see training.tsx handleStartTraining, which now sends it on upload).
      // Sessions without it fall back to visible-to-everyone below.
      process:        d.process        ?? null,
      project:        d.project        ?? null,
    };
  } catch { return null; }
}

async function apiFetchStatus(): Promise<ServerStatus | null> {
  try {
    const r = await fetch(`${SERVER_BASE}/api/status`);
    return r.ok ? r.json() : null;
  } catch { return null; }
}

function extractSessions(tree: FileNode): ModelSession[] {
  if (!tree.children) return [];
  return tree.children
    .filter((n) => n.type === 'directory' && n.name.startsWith('train_'))
    .map((node) => {
      const sessionId  = node.name.replace('train_', '');
      const weightsDir = node.children?.find((c) => c.name === 'weights');
      const hasResults = !!node.children?.find(
        (c) => c.name === 'results.csv' || c.name === 'results'
      );
      return {
        sessionId,
        folderPath:     node.path,
        hasBestPt:      !!weightsDir?.children?.find((c) => c.name === 'best.pt'),
        hasResultsFile: hasResults,
      };
    });
}

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────
function scoreColor(v: number, theme: Theme): string {
  if (v >= 0.9) return theme.palette.success.main;
  if (v >= 0.7) return theme.palette.warning.main;
  return theme.palette.error.main;
}

const IMAGE_LABELS: Record<string, string> = {
  'train_batch0.jpg':                'Train Batch 0',
  'train_batch1.jpg':                'Train Batch 1',
  'train_batch2.jpg':                'Train Batch 2',
  'val_batch0_labels.jpg':           'Val Labels 0',
  'val_batch0_pred.jpg':             'Val Predictions 0',
  'val_batch1_labels.jpg':           'Val Labels 1',
  'val_batch1_pred.jpg':             'Val Predictions 1',
  'BoxF1_curve.png':                 'F1 Curve',
  'BoxP_curve.png':                  'Precision Curve',
  'BoxPR_curve.png':                 'PR Curve',
  'BoxR_curve.png':                  'Recall Curve',
  'confusion_matrix.png':            'Confusion Matrix',
  'confusion_matrix_normalized.png': 'Confusion Matrix (norm)',
  'labels.jpg':                      'Label Distribution',
  'results.png':                     'Training Results',
};

// ─────────────────────────────────────────────
// ACTIVE TRAINING BANNER
// ─────────────────────────────────────────────
const ActiveTrainingBanner: React.FC<{ onRefresh: () => void }> = ({ onRefresh }) => {
  const theme = useTheme();
  const [status,  setStatus]  = useState<ServerStatus | null>(null);
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const poll = async () => { const s = await apiFetchStatus(); setStatus(s); };
    poll();
    const iv = setInterval(poll, 3000);
    return () => clearInterval(iv);
  }, []);

  useEffect(() => {
    if (!status || status.active_sessions === 0) { setElapsed(0); return; }
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [status?.active_sessions]);

  const prevActive = React.useRef(0);
  useEffect(() => {
    if (status && prevActive.current > 0 && status.active_sessions === 0) onRefresh();
    prevActive.current = status?.active_sessions ?? 0;
  }, [status?.active_sessions, onRefresh]);

  // แสดงเสมอ ถ้าไม่มี status ยัง loading
  if (!status) return null;

  const isActive = status.active_sessions > 0;

  const fmt = (s: number) => {
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    if (h > 0) return `${h}h ${m}m ${sec}s`;
    if (m > 0) return `${m}m ${sec}s`;
    return `${sec}s`;
  };

  return (
    <Box sx={{
      display: 'grid',
      gridTemplateColumns: 'auto 1fr',
      border: '1px solid',
      borderColor: isActive ? alpha('#22c55e', 0.3) : 'divider',
      borderRadius: 2,
      overflow: 'hidden',
      mb: 3,
      transition: 'border-color 0.4s',
    }}>

      {/* ===== ซ้าย: GPU + Core Grid ===== */}
      <Box sx={{
        p: 2,
        borderRight: '1px solid',
        borderColor: isActive ? alpha('#22c55e', 0.2) : 'divider',
        minWidth: 580,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 1.2,
        transition: 'background 0.4s, border-color 0.4s',
        '@keyframes gpuPulse': {
          '0%, 100%': { opacity: 0.3 },
          '50%': { opacity: 0.7 },
        },
      }}>

        <GpuSvg active={isActive} />

        <Typography variant="caption" sx={{
          fontSize: '0.62rem',
          fontWeight: 600,
          color: isActive ? '#16a34a' : 'text.secondary',
          letterSpacing: '0.04em',
          transition: 'color 0.4s',
        }}>
          {status.gpu_name}
        </Typography>

        {/* Core Grid 4×2 */}
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '4px', width: '100%' }}>
          {Array.from({ length: 8 }).map((_, i) => {
            const active = i < status.active_sessions;
            return (
              <Box key={i} sx={{
                height: 22,
                borderRadius: '4px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: '0.5rem',
                fontWeight: 500,
                transition: 'all 0.4s',
                overflow: 'hidden',
                position: 'relative',
                ...(active ? {
                  bgcolor: alpha('#22c55e', 0.1),
                  border: '1px solid rgba(34,197,94,0.35)',
                  color: '#16a34a',
                  '&::after': {
                    content: '""',
                    position: 'absolute',
                    inset: 0,
                    background: 'linear-gradient(90deg, transparent 0%, rgba(34,197,94,0.18) 50%, transparent 100%)',
                    backgroundSize: '200% 100%',
                    animation: 'shimmer 2s linear infinite',
                  },
                  '@keyframes shimmer': {
                    '0%': { backgroundPosition: '-200% 0' },
                    '100%': { backgroundPosition: '200% 0' },
                  },
                } : {
                  bgcolor: 'background.paper',
                  border: '1px solid',
                  borderColor: 'divider',
                  color: 'text.disabled',
                }),
              }}>
                {active ? `S${i + 1}` : 'idle'}
              </Box>
            );
          })}
        </Box>

        <Typography variant="caption" sx={{ fontSize: '0.58rem', color: 'text.disabled' }}>
          {isActive
            ? `${status.active_sessions} of 8 cores active`
            : 'all cores idle'}
        </Typography>
      </Box>

      {/* ===== ขวา: Info ===== */}
      <Box sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
        {/* Progress bar ด้านบนสุด */}
        {isActive && (
          <LinearProgress
            color="success"
            sx={{
              height: 3,
              borderRadius: 0,
              '& .MuiLinearProgress-bar': { borderRadius: 0 },
            }}
          />
        )}

        <Box sx={{ px: 2.5, py: 2, display: 'flex', flexDirection: 'column', gap: 0.6 }}>
          {/* Row 1: dot + title + chip */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Box sx={{
              width: 8, height: 8, borderRadius: '50%', flexShrink: 0,
              bgcolor: isActive ? '#22c55e' : 'text.disabled',
              transition: 'background 0.4s',
              ...(isActive && {
                animation: 'dotPulse 1.5s ease-in-out infinite',
                '@keyframes dotPulse': {
                  '0%, 100%': { transform: 'scale(1)', opacity: 1 },
                  '50%': { transform: 'scale(1.6)', opacity: 0.5 },
                },
              }),
            }} />

            <Typography variant="body2" fontWeight={700} sx={{ fontSize: '0.82rem' }}>
              {isActive ? 'Training in progress' : 'No active training'}
              {isActive && (
                <Typography component="span" sx={{ ml: 1, fontSize: '0.72rem', color: 'text.secondary', fontWeight: 400 }}>
                  {status.active_sessions} active session{status.active_sessions > 1 ? 's' : ''}
                </Typography>
              )}
            </Typography>

            <Chip
              label={isActive ? 'Running' : 'Idle'}
              size="small"
              color={isActive ? 'success' : 'default'}
              variant="outlined"
              sx={{
                height: 18,
                fontSize: '0.56rem',
                fontWeight: 700,
                ...(isActive && {
                  animation: 'chipFade 2s ease-in-out infinite',
                  '@keyframes chipFade': {
                    '0%, 100%': { opacity: 1 },
                    '50%': { opacity: 0.4 },
                  },
                }),
              }}
            />
          </Box>

          {/* Row 2: device info + elapsed */}
          <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem' }}>
            {status.device === 'cuda'
              ? `GPU · ${status.gpu_name ?? 'CUDA'}`
              : 'CPU Mode'}
            {isActive && elapsed > 0 && ` · Running for ${fmt(elapsed)}`}
          </Typography>

          {/* Row 3: auto-refresh hint */}
          {isActive && (
            <Typography variant="caption" color="text.disabled" sx={{ fontSize: '0.6rem' }}>
              Page will auto-refresh when done
            </Typography>
          )}
        </Box>
      </Box>
    </Box>
  );
};

// ─────────────────────────────────────────────
// METRICS LEGEND  — open by default
// ─────────────────────────────────────────────
const METRICS_LEGEND = [
  {
    key: 'mAP@50',
    color: '#4ade80',
    title: 'mAP@50 — Mean Average Precision at IoU 0.5',
    desc: 'The primary accuracy metric. Measures how well the model detects objects when a predicted bounding box must overlap the ground-truth box by at least 50% (IoU ≥ 0.5). Higher is better. ≥ 90% is considered excellent for most industrial use cases.',
  },
  {
    key: 'Precision (P)',
    color: '#60a5fa',
    title: 'Precision (P) — Of all detections, how many were correct?',
    desc: 'Precision = True Positives / (True Positives + False Positives). A low value means the model is producing many false alarms. If P shows 0% this is a known YOLO reporting artifact on small datasets — check the Results image for the actual curve.',
  },
  {
    key: 'Recall (R)',
    color: '#f472b6',
    title: 'Recall (R) — Of all real objects, how many were found?',
    desc: 'Recall = True Positives / (True Positives + False Negatives). A low value means the model is missing real objects. If R shows 0% it is likely a YOLO CSV artifact, not a true failure — inspect the Recall Curve image for confirmation.',
  },
  {
    key: 'mAP@50:95',
    color: '#fb923c',
    title: 'mAP@50:95 — Stricter multi-threshold accuracy',
    desc: 'Averages mAP across IoU thresholds from 0.50 to 0.95 (step 0.05). This is the standard COCO benchmark metric and significantly harder to achieve. Values of 40–60% are common for single-class models on small datasets.',
  },
];

const MetricsLegend: React.FC = () => {
  const theme = useTheme();
  const [open, setOpen] = useState(true);

  return (
    <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, mb: 3, overflow: 'hidden' }}>
      <Box
        onClick={() => setOpen((v) => !v)}
        sx={{
          px: 2.5, py: 1.5,
          display: 'flex', alignItems: 'center', gap: 1.5,
          cursor: 'pointer',
          bgcolor: alpha(theme.palette.primary.main, 0.04),
          '&:hover': { bgcolor: alpha(theme.palette.primary.main, 0.08) },
          transition: 'background 0.15s',
        }}
      >
        <HelpIcon sx={{ fontSize: 18, color: 'primary.main' }} />
        <Typography variant="body2" fontWeight={700} sx={{ flexGrow: 1, fontSize: '0.82rem' }}>
          How to interpret the metrics
        </Typography>
        {open
          ? <ExpandLessIcon fontSize="small" sx={{ color: 'text.secondary' }} />
          : <ExpandMoreIcon fontSize="small" sx={{ color: 'text.secondary' }} />
        }
      </Box>

      <Collapse in={open}>
        <Box sx={{ px: 2.5, py: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {METRICS_LEGEND.map((m) => (
            <Box key={m.key} sx={{ display: 'flex', gap: 1.5 }}>
              <Box sx={{ width: 3, borderRadius: 2, flexShrink: 0, bgcolor: m.color, alignSelf: 'stretch' }} />
              <Box>
                <Typography variant="caption" sx={{ fontWeight: 700, display: 'block', mb: 0.4, fontSize: '0.72rem', color: m.color }}>
                  {m.title}
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.68rem', lineHeight: 1.7 }}>
                  {m.desc}
                </Typography>
              </Box>
            </Box>
          ))}

          {/* Quick reference table */}
          <Box sx={{ mt: 1, border: '1px solid', borderColor: 'divider', borderRadius: 1.5, overflow: 'hidden' }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', bgcolor: alpha(theme.palette.action.hover, 0.5), px: 2, py: 0.8 }}>
              {['Score', 'Rating', 'What it means'].map((h) => (
                <Typography key={h} variant="caption" sx={{ fontWeight: 700, fontSize: '0.62rem', textTransform: 'uppercase', letterSpacing: 0.8 }}>{h}</Typography>
              ))}
            </Box>
            {[
              ['≥ 90%',  '🟢 Excellent', 'Production ready'],
              ['70–89%', '🟡 Good',       'Suitable for most tasks'],
              ['< 70%',  '🔴 Low',        'Needs more data / tuning'],
            ].map(([score, rating, meaning]) => (
              <Box key={score} sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', px: 2, py: 0.7, borderTop: '1px solid', borderColor: 'divider' }}>
                <Typography variant="caption" sx={{ fontSize: '0.66rem', fontWeight: 700 }}>{score}</Typography>
                <Typography variant="caption" sx={{ fontSize: '0.66rem' }}>{rating}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.66rem' }}>{meaning}</Typography>
              </Box>
            ))}
          </Box>
        </Box>
      </Collapse>
    </Box>
  );
};

// ─────────────────────────────────────────────
// SKELETON
// ─────────────────────────────────────────────
const CardSkeleton: React.FC = () => (
  <Card variant="outlined" sx={{ borderRadius: 2 }}>
    <CardContent sx={{ p: 2.5 }}>
      <Skeleton variant="text" width="65%" height={24} />
      <Skeleton variant="text" width="40%" height={14} sx={{ mb: 1.5 }} />
      <Skeleton variant="rectangular" height={80} sx={{ borderRadius: 1.5, mb: 1.5 }} />
      <Box display="flex" gap={0.8}>
        <Skeleton variant="rounded" width={54} height={20} />
        <Skeleton variant="rounded" width={64} height={20} />
      </Box>
    </CardContent>
  </Card>
);

// ─────────────────────────────────────────────
// LIGHTBOX
// ─────────────────────────────────────────────
interface LightboxProps {
  images: ArtifactImage[];
  initialIndex: number;
  onClose: () => void;
}

const Lightbox: React.FC<LightboxProps> = ({ images, initialIndex, onClose }) => {
  const [idx, setIdx] = useState(initialIndex);
  const img = images[idx];

  const prev = useCallback(() => setIdx((i) => (i - 1 + images.length) % images.length), [images.length]);
  const next = useCallback(() => setIdx((i) => (i + 1) % images.length), [images.length]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape')     onClose();
      if (e.key === 'ArrowLeft')  prev();
      if (e.key === 'ArrowRight') next();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose, prev, next]);
if (!images) return <Loader />;
  return (
    <Box onClick={onClose} sx={{
      position: 'fixed', inset: 0, zIndex: 9999,
      bgcolor: 'rgba(0,0,0,0.92)',
      display: 'flex', flexDirection: 'column',
      alignItems: 'center', justifyContent: 'center',
      backdropFilter: 'blur(8px)',
      animation: 'lbIn 0.15s ease',
      '@keyframes lbIn': { from: { opacity: 0 }, to: { opacity: 1 } },
    }}>
      <IconButton onClick={onClose} sx={{ position: 'absolute', top: 16, right: 16, zIndex: 1, bgcolor: alpha('#fff', 0.12), color: '#fff', '&:hover': { bgcolor: alpha('#fff', 0.22) } }}>
        <CloseIcon />
      </IconButton>
      <Typography sx={{ position: 'absolute', top: 22, left: '50%', transform: 'translateX(-50%)', color: alpha('#fff', 0.55), fontSize: '0.72rem', pointerEvents: 'none' }}>
        {idx + 1} / {images.length}
      </Typography>
      {images.length > 1 && (
        <IconButton onClick={(e) => { e.stopPropagation(); prev(); }} sx={{ position: 'absolute', left: { xs: 8, sm: 20 }, top: '50%', transform: 'translateY(-50%)', bgcolor: alpha('#fff', 0.1), color: '#fff', zIndex: 1, '&:hover': { bgcolor: alpha('#fff', 0.2) } }}>
          <PrevIcon fontSize="large" />
        </IconButton>
      )}
      <Box onClick={(e) => e.stopPropagation()} sx={{ maxWidth: '90vw', maxHeight: '88vh', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 }}>
        <Box component="img" key={idx} src={img.url} alt={IMAGE_LABELS[img.name] ?? img.name}
          sx={{ maxWidth: '100%', maxHeight: '82vh', objectFit: 'contain', borderRadius: 2, boxShadow: '0 12px 60px rgba(0,0,0,0.7)', display: 'block', animation: 'lbScale 0.12s ease', '@keyframes lbScale': { from: { transform: 'scale(0.95)', opacity: 0 }, to: { transform: 'scale(1)', opacity: 1 } } }}
        />
        <Typography sx={{ color: alpha('#fff', 0.65), fontSize: '0.78rem' }}>
          {IMAGE_LABELS[img.name] ?? img.name}
        </Typography>
      </Box>
      {images.length > 1 && (
        <IconButton onClick={(e) => { e.stopPropagation(); next(); }} sx={{ position: 'absolute', right: { xs: 8, sm: 20 }, top: '50%', transform: 'translateY(-50%)', bgcolor: alpha('#fff', 0.1), color: '#fff', zIndex: 1, '&:hover': { bgcolor: alpha('#fff', 0.2) } }}>
          <NextIcon fontSize="large" />
        </IconButton>
      )}
    </Box>
  );
};

// ─────────────────────────────────────────────
// IMAGE GRID
// ─────────────────────────────────────────────
const IMG_H = 180;

const ImageGrid: React.FC<{ images: ArtifactImage[]; filter: string }> = ({ images, filter }) => {
  const theme   = useTheme();
  const isSmall = useMediaQuery(theme.breakpoints.down('sm'));
  const isMd    = useMediaQuery(theme.breakpoints.down('md'));
  const cols    = isSmall ? 2 : isMd ? 3 : 4;
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  const filtered = filter === 'all' ? images : images.filter((img) => img.category === filter);

  if (filtered.length === 0) {
    return (
      <Box textAlign="center" py={6}>
        <PhotoLibraryIcon sx={{ fontSize: 48, color: 'action.disabled', mb: 1.5 }} />
        <Typography color="text.secondary" variant="body2">No images in this category</Typography>
      </Box>
    );
  }

  return (
    <>
      {lightboxIdx !== null && (
        <Lightbox images={filtered} initialIndex={lightboxIdx} onClose={() => setLightboxIdx(null)} />
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, 1fr)`, gap: 1.5 }}>
        {filtered.map((img, i) => (
          <Box key={`${img.name}-${i}`} onClick={() => setLightboxIdx(i)} sx={{
            borderRadius: 2, overflow: 'hidden',
            border: '1px solid', borderColor: 'divider',
            bgcolor: theme.palette.mode === 'dark' ? '#0d0d0d' : '#f7f7f7',
            display: 'flex', flexDirection: 'column',
            cursor: 'zoom-in',
            transition: 'transform 0.15s, box-shadow 0.15s, border-color 0.15s',
            '&:hover': { transform: 'translateY(-2px)', boxShadow: theme.shadows[8], borderColor: 'primary.main', '& .lb-overlay': { opacity: 1 } },
          }}>
            <Box sx={{ width: '100%', height: IMG_H, position: 'relative', bgcolor: theme.palette.mode === 'dark' ? '#111' : '#eee', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Box component="img" src={img.url} alt={IMAGE_LABELS[img.name] ?? img.name} loading="lazy"
                sx={{ width: '100%', height: '100%', objectFit: 'contain', display: 'block' }}
                onError={(e: React.SyntheticEvent<HTMLImageElement>) => {
                  const el = e.currentTarget;
                  el.style.display = 'none';
                  if (el.parentElement) el.parentElement.innerHTML = '<span style="color:#999;font-size:0.7rem;padding:8px">Failed to load</span>';
                }}
              />
              <Box className="lb-overlay" sx={{ position: 'absolute', inset: 0, bgcolor: alpha(theme.palette.primary.main, 0.15), display: 'flex', alignItems: 'center', justifyContent: 'center', opacity: 0, transition: 'opacity 0.15s' }}>
                <ZoomInIcon sx={{ color: '#fff', fontSize: 38, filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.6))' }} />
              </Box>
            </Box>
            <Box sx={{ px: 1.2, py: 0.8, bgcolor: alpha(theme.palette.background.paper, 0.95), borderTop: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" sx={{ fontSize: '0.62rem', color: 'text.secondary', display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {IMAGE_LABELS[img.name] ?? img.name}
              </Typography>
            </Box>
          </Box>
        ))}
      </Box>
    </>
  );
};

// ─────────────────────────────────────────────
// SESSION CARD
// ─────────────────────────────────────────────
const SessionCard: React.FC<{
  session: ModelSession; index: number;
  loadingInfo: boolean; onClick: () => void;
  isTraining?: boolean;
  onDelete?: (sessionId: string) => void;
  onRename?: (sessionId: string, newName: string) => void;
}> = ({ session, index, loadingInfo, onClick, isTraining = false, onDelete, onRename }) => {
  const theme   = useTheme();
  const info    = session.info;
  const fm      = info?.finalMetrics;
  const dateStr = info?.createdAt
    ? new Date(info.createdAt * 1000).toLocaleDateString('en-GB', { dateStyle: 'short' })
    : null;

  const mapVal   = fm?.mAP50 ?? 0;
  const mapColor = fm ? scoreColor(mapVal, theme) : theme.palette.text.disabled;
  const mapPct   = fm ? (mapVal * 100).toFixed(1) : null;
  const [deleting, setDeleting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(info?.modelName ?? '');
  const [savingName, setSavingName] = useState(false);

  const handleSaveName = async (e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation();
    const trimmed = nameDraft.trim();
    if (!trimmed) return;
    setSavingName(true);
    const ok = await apiRenameSession(session.sessionId, trimmed);
    setSavingName(false);
    if (ok) {
      onRename?.(session.sessionId, trimmed);
      setEditingName(false);
    } else {
      showSnackbar('Rename failed — the training server does not support renaming yet', 'error');
    }
  };
  const handleDelete = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirmOpen) {
      setConfirmOpen(true);   // กดครั้งแรก = ขอยืนยัน
      setTimeout(() => setConfirmOpen(false), 3000); // reset หลัง 3 วิ
      return;
    }
    // กดครั้งสอง = ยืนยันลบ
    setDeleting(true);
    const ok = await apiDeleteSession(session.sessionId);
    if (ok) onDelete?.(session.sessionId);
    else setDeleting(false);
  };
  const disabled = isTraining;
  if (loadingInfo) return <Loader />;
  return (
    <Card variant="outlined" sx={{
      borderRadius: 1,
      transition: 'box-shadow 0.2s, border-color 0.2s',
      opacity: disabled ? 0.65 : 1,
      borderColor: disabled ? 'info.main' : undefined,
      ...(disabled ? {} : { '&:hover': { boxShadow: theme.shadows[6] } }),
      position: 'relative',
      overflow: 'hidden',
    }}>
      {disabled && (
        <LinearProgress
          color="info"
          sx={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, zIndex: 1 }}
        />
      )}
      {!disabled && !deleting && onDelete && (
        <Box
          sx={{
            position: 'absolute', top: 8, right: 8, zIndex: 2,
            opacity: 0, transition: 'opacity 0.15s',
            '.MuiCard-root:hover &': { opacity: 1 },
          }}
        >
          <Tooltip title={confirmOpen ? 'Click again to confirm delete' : 'Delete session'}>
            <IconButton
              size="small"
              onClick={handleDelete}
              sx={{
                width: 26, height: 26,
                bgcolor: confirmOpen
                  ? alpha(theme.palette.error.main, 0.15)
                  : alpha(theme.palette.background.paper, 0.9),
                border: '1px solid',
                borderColor: confirmOpen ? 'error.main' : 'divider',
                color: confirmOpen ? 'error.main' : 'text.secondary',
                '&:hover': {
                  bgcolor: alpha(theme.palette.error.main, 0.12),
                  borderColor: 'error.main',
                  color: 'error.main',
                },
              }}
            >
              {confirmOpen
                ? <DeleteForeverIcon sx={{ fontSize: 14 }} />
                : <DeleteOutlineIcon sx={{ fontSize: 14 }} />
              }
            </IconButton>
          </Tooltip>
        </Box>
      )}

      {deleting && (
        <Box sx={{ position: 'absolute', inset: 0, zIndex: 3, display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: alpha(theme.palette.background.paper, 0.7) }}>
          <CircularProgress size={24} color="error" />
        </Box>
      )}
      <CardActionArea
        component="div"
        onClick={disabled ? undefined : onClick}
        disabled={disabled}
        sx={{ p: 0, cursor: disabled ? 'not-allowed' : 'pointer' }}
      >
        <CardContent sx={{ p: 0 }}>
          {/* mAP Banner */}
          {loadingInfo ? (
            <Skeleton variant="rectangular" height={72} />
          ) : fm ? (
            <Box sx={{ bgcolor: alpha(mapColor, 0.08), borderBottom: `3px solid ${mapColor}`, px: 2.5, py: 1.4, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Box>
                <Typography sx={{ fontWeight: 900, lineHeight: 1, fontSize: '2rem', color: mapColor }}>
                  {mapPct}<Typography component="span" sx={{ fontSize: '1rem', opacity: 0.7 }}>%</Typography>
                </Typography>
                <Typography variant="caption" sx={{ fontSize: '0.6rem', textTransform: 'uppercase', letterSpacing: 1, color: mapColor, opacity: 0.8 }}>mAP@50</Typography>
              </Box>
              <Box textAlign="right">
                <Typography sx={{ fontSize: '0.82rem', color: 'text.primary', fontWeight: 700 }}>P {(fm.precision * 100).toFixed(0)}%</Typography>
                <Typography sx={{ fontSize: '0.82rem', color: 'text.secondary', fontWeight: 600 }}>R {(fm.recall * 100).toFixed(0)}%</Typography>
                <Typography sx={{ fontSize: '0.7rem', color: 'text.disabled' }}>50:95 {(fm.mAP5095 * 100).toFixed(1)}%</Typography>
              </Box>
            </Box>
          ) : (
            <Box sx={{ bgcolor: alpha(theme.palette.action.hover, 0.5), borderBottom: `3px solid ${theme.palette.divider}`, px: 2.5, py: 1.4, display: 'flex', alignItems: 'center', gap: 1 }}>
              <InfoIcon sx={{ fontSize: 16, color: 'text.disabled' }} />
              <Typography variant="caption" color="text.disabled" sx={{ fontSize: '0.68rem' }}>
                {info ? 'No metrics available' : 'Loading…'}
              </Typography>
            </Box>
          )}

          {/* Body */}
          <Box sx={{ px: 2.5, pt: 1.4, pb: 2 }}>
            <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={1}>
              <Box flex={1} mr={1} minWidth={0}>
                {loadingInfo ? (
                  <Skeleton variant="text" width="70%" height={22} />
                ) : editingName ? (
                  <Box display="flex" alignItems="center" gap={0.5} onClick={(e) => e.stopPropagation()}>
                    <TextField
                      size="small"
                      variant="standard"
                      autoFocus
                      fullWidth
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      disabled={savingName}
                      onKeyDown={(e) => {
                        // Stop Space/Enter from bubbling to the card's ButtonBase
                        // (CardActionArea), which otherwise treats them as an
                        // "activate" trigger and navigates into the card.
                        e.stopPropagation();
                        if (e.key === 'Enter') handleSaveName(e);
                        if (e.key === 'Escape') {
                          setEditingName(false);
                          setNameDraft(info?.modelName ?? '');
                        }
                      }}
                      onKeyUp={(e) => e.stopPropagation()}
                      sx={{ '& .MuiInputBase-input': { fontSize: '0.85rem' } }}
                    />
                    <IconButton size="small" onClick={handleSaveName} disabled={savingName} sx={{ width: 22, height: 22 }}>
                      {savingName ? <CircularProgress size={12} /> : <CheckSmallIcon sx={{ fontSize: 14 }} />}
                    </IconButton>
                    <IconButton
                      size="small"
                      disabled={savingName}
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingName(false);
                        setNameDraft(info?.modelName ?? '');
                      }}
                      sx={{ width: 22, height: 22 }}
                    >
                      <CloseIcon sx={{ fontSize: 14 }} />
                    </IconButton>
                  </Box>
                ) : (
                  <Box display="flex" alignItems="center" gap={0.4} minWidth={0}>
                    <Typography variant="subtitle2" fontWeight={700} sx={{ fontSize: '0.88rem', lineHeight: 1.3, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {info?.modelName ?? `Session ${index + 1}`}
                    </Typography>
                    {onRename && !loadingInfo && (
                      <IconButton
                        size="small"
                        onClick={(e) => {
                          e.stopPropagation();
                          setNameDraft(info?.modelName ?? '');
                          setEditingName(true);
                        }}
                        sx={{ width: 18, height: 18, flexShrink: 0 }}
                      >
                        <EditIcon sx={{ fontSize: 12 }} />
                      </IconButton>
                    )}
                  </Box>
                )}
                <Typography variant="caption" color="text.disabled" sx={{ fontSize: '0.58rem' }}>
                  {session.sessionId}{dateStr ? ` · ${dateStr}` : ''}
                </Typography>
              </Box>
              <Box display="flex" flexDirection="column" gap={0.5} alignItems="flex-end">
                {disabled ? (
                  <Chip
                    icon={<HourglassIcon sx={{ fontSize: '10px !important' }} />}
                    label="Training…"
                    size="small" color="info" variant="outlined"
                    sx={{ height: 18, fontSize: '0.55rem', flexShrink: 0 }}
                  />
                ) : session.hasBestPt ? (
                  <Chip icon={<CheckIcon sx={{ fontSize: '10px !important' }} />} label="best.pt" size="small" color="success" variant="outlined" sx={{ height: 18, fontSize: '0.55rem', flexShrink: 0 }} />
                ) : (
                  <Chip icon={<WarningIcon sx={{ fontSize: '10px !important' }} />} label="no weight" size="small" color="warning" variant="outlined" sx={{ height: 18, fontSize: '0.55rem', flexShrink: 0 }} />
                )}
                {!loadingInfo && info?.hasDataset && (
                  <Chip icon={<DatasetIcon sx={{ fontSize: '10px !important' }} />} label="dataset" size="small" color="info" variant="outlined" sx={{ height: 18, fontSize: '0.55rem', flexShrink: 0 }} />
                )}
              </Box>
            </Box>

            {!loadingInfo && info && info.classes.length > 0 && (
              <Box display="flex" gap={0.4} flexWrap="wrap" mb={1} alignItems="center">
                <LabelIcon sx={{ fontSize: 11, color: 'text.disabled' }} />
                {info.classes.slice(0, 6).map((cls) => (
                  <Typography key={cls} variant="caption" color="text.secondary" sx={{ fontSize: '0.6rem' }}>{cls}</Typography>
                ))}
                {info.classes.length > 6 && (
                  <Typography variant="caption" color="text.disabled" sx={{ fontSize: '0.58rem' }}>+{info.classes.length - 6}</Typography>
                )}
              </Box>
            )}

            {!loadingInfo && info && (
              <Box display="flex" gap={0.5} flexWrap="wrap">
                {info.args?.epochs    && <Chip label={`${info.args.epochs} ep`}   size="small" variant="outlined" sx={{ height: 18, fontSize: '0.56rem' }} />}
                {info.args?.imgsz     && <Chip label={`${info.args.imgsz}px`}     size="small" variant="outlined" sx={{ height: 18, fontSize: '0.56rem' }} />}
                {info.args?.optimizer && <Chip label={info.args.optimizer}          size="small" color="primary" variant="outlined" sx={{ height: 18, fontSize: '0.56rem' }} />}
                {info.numClasses > 0  && <Chip icon={<LabelIcon sx={{ fontSize: '9px !important' }} />} label={`${info.numClasses} cls`} size="small" color="secondary" variant="outlined" sx={{ height: 18, fontSize: '0.56rem' }} />}
                {info.artifactImages.length > 0 && <Chip icon={<PhotoLibraryIcon sx={{ fontSize: '9px !important' }} />} label={`${info.artifactImages.length} imgs`} size="small" variant="outlined" sx={{ height: 18, fontSize: '0.56rem' }} />}
              </Box>
            )}
            {loadingInfo && (
              <Box display="flex" gap={0.6}>
                <Skeleton variant="rounded" width={52} height={18} />
                <Skeleton variant="rounded" width={60} height={18} />
                <Skeleton variant="rounded" width={44} height={18} />
              </Box>
            )}
          </Box>
        </CardContent>
      </CardActionArea>
    </Card>
  );
};

// ─────────────────────────────────────────────
// DETAIL VIEW
// ─────────────────────────────────────────────
const DetailView: React.FC<{ session: ModelSession; onBack: () => void }> = ({ session: init, onBack }) => {
  const theme   = useTheme();
  const isSmall = useMediaQuery(theme.breakpoints.down('sm'));

  const [session,   setSession]   = useState<ModelSession>(init);
  const [imgFilter, setImgFilter] = useState<'all' | 'detection' | 'curve' | 'matrix' | 'other'>('all');
  const [loading,   setLoading]   = useState(!init.info);

  useEffect(() => {
    setSession(init);
    setImgFilter('all');
    if (!init.info) {
      setLoading(true);
      apiFetchSessionInfo(init.sessionId).then((info) => {
        if (info) setSession((prev) => ({ ...prev, info }));
        setLoading(false);
      });
    } else {
      setLoading(false);
    }
  }, [init.sessionId]);

  const info     = session.info;
  const fm       = info?.finalMetrics;
  const args     = info?.args ?? {};
  const mapColor = fm ? scoreColor(fm.mAP50, theme) : theme.palette.text.disabled;

  const dateStr = info?.createdAt
    ? new Date(info.createdAt * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })
    : null;

  const imgCounts = {
    all:       info?.artifactImages.length ?? 0,
    detection: info?.artifactImages.filter((i) => i.category === 'detection').length ?? 0,
    curve:     info?.artifactImages.filter((i) => i.category === 'curve').length     ?? 0,
    matrix:    info?.artifactImages.filter((i) => i.category === 'matrix').length    ?? 0,
    other:     info?.artifactImages.filter((i) => i.category === 'other').length     ?? 0,
  };
  if (loading) return <Loader />;
  return (
    <Box>
      {/* Top bar */}
      <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={3} flexWrap="wrap" gap={1.5}>
        <Box display="flex" alignItems="flex-start" gap={1.5}>
          <IconButton onClick={onBack} size="small"><ArrowBackIcon fontSize="small" /></IconButton>
          <Box>
            <Box display="flex" alignItems="center" gap={1} flexWrap="wrap">
              {loading
                ? <Skeleton variant="text" width={180} height={28} />
                : <Typography               
                    fontWeight="900"
                    variant={"h6"}
                    sx={{
                      fontSize: { xs: "1.1rem", sm: "1.5rem" },
                      lineHeight: 1.2,
                      flexGrow: 1,
                      minWidth: 0,
                    }}>
                  {info?.modelName 
                    ? `Class ${info.modelName}` 
                    : `Session ${init.sessionId}`}
                </Typography>
              }
              {!loading && session.hasBestPt && <Chip label="best.pt" size="small" color="success" sx={{ height: 20, fontSize: '0.6rem' }} />}
              {loading && <CircularProgress size={14} />}
            </Box>
          </Box>
        </Box>
        {!loading && session.hasBestPt && (
          <Button variant="contained" size="small" startIcon={<DownloadIcon />}
            href={`${SERVER_BASE}/download/model?session_id=${init.sessionId}`}>
            Download best.pt
            {info?.modelSizeKb && <Typography component="span" sx={{ ml: 0.8, opacity: 0.7, fontSize: '0.62rem' }}>({info.modelSizeKb} KB)</Typography>}
          </Button>
        )}
      </Box>

      {/* mAP bar */}
      {!loading && fm && (
        <Box sx={{ border: '1px solid', borderColor: alpha(mapColor, 0.3), borderRadius: 1, mb: 3, overflow: 'hidden' }}>
          <Box sx={{ bgcolor: alpha(mapColor, 0.08), borderBottom: `3px solid ${mapColor}`, px: 3, py: 2, display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
            <Box>
              <Typography sx={{ fontWeight: 900, fontSize: '2.6rem', color: mapColor, lineHeight: 1 }}>
                {(fm.mAP50 * 100).toFixed(1)}<Typography component="span" sx={{ fontSize: '1.1rem', opacity: 0.7 }}>%</Typography>
              </Typography>
              <Typography variant="caption" sx={{ textTransform: 'uppercase', letterSpacing: 1, color: mapColor, opacity: 0.85, fontSize: '0.65rem' }}>
                mAP@50 — Model Accuracy
              </Typography>
            </Box>
            <Divider orientation="vertical" flexItem sx={{ display: { xs: 'none', sm: 'block' } }} />
            <Box display="flex" gap={4}>
              {[
                { label: 'Precision', v: fm.precision },
                { label: 'Recall',    v: fm.recall    },
                { label: 'mAP 50:95', v: fm.mAP5095   },
              ].map(({ label, v }) => (
                <Box key={label} textAlign="center">
                  <Typography sx={{ fontWeight: 700, fontSize: '1.1rem', color: scoreColor(v, theme) }}>{(v * 100).toFixed(1)}%</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ fontSize: '0.6rem', textTransform: 'uppercase', letterSpacing: 0.8 }}>{label}</Typography>
                </Box>
              ))}
            </Box>
          </Box>
        </Box>
      )}

      {/* Metrics Legend */}
      {!loading && <MetricsLegend />}

      {/* Images */}
      {loading ? (
        <Box display="flex" justifyContent="center" py={8}><CircularProgress /></Box>
      ) : (
        <>
          {imgCounts.all > 0 && (
            <Box
              sx={{
                display: 'flex',
                gap: '4px',
                p: '4px',
                bgcolor: 'action.hover',
                borderRadius: 2.5,
                width: 'fit-content',
                mb: 2.5,
              }}
            >
              {(['all', 'detection', 'curve', 'matrix', 'other'] as const).map((key) => {
                const labels = { all: 'All', detection: 'Detection', curve: 'Curves', matrix: 'Matrix', other: 'Other' };
                const cnt = imgCounts[key];
                if (!cnt) return null;
                const isActive = imgFilter === key;
                return (
                  <Box
                    key={key}
                    component="button"
                    onClick={() => setImgFilter(key)}
                    sx={{
                      display: 'flex', alignItems: 'center', gap: '6px',
                      px: 1.75, py: 0.75,
                      borderRadius: 1.5,
                      border: '0.5px solid',
                      borderColor: isActive ? 'divider' : 'transparent',
                      bgcolor: isActive ? 'background.paper' : 'transparent',
                      cursor: 'pointer',
                      fontSize: '0.8rem',
                      fontWeight: isActive ? 500 : 400,
                      color: isActive ? 'text.primary' : 'text.secondary',
                      transition: 'all 0.15s',
                      whiteSpace: 'nowrap',
                      '&:hover': {
                        bgcolor: 'background.paper',
                        color: 'text.primary',
                      },
                    }}
                  >
                    {labels[key]}
                    <Box
                      component="span"
                      sx={{
                        fontSize: '0.65rem',
                        fontWeight: 500,
                        px: '6px', py: '1px',
                        borderRadius: '20px',
                        bgcolor: isActive ? 'primary.main' : 'action.selected',
                        color: isActive ? 'primary.contrastText' : 'text.secondary',
                        lineHeight: 1.5,
                      }}
                    >
                      {cnt}
                    </Box>
                  </Box>
                );
              })}
            </Box>
          )}
          {imgCounts.all === 0 ? (
            <Box textAlign="center" py={8}>
              <PhotoLibraryIcon sx={{ fontSize: 52, color: 'action.disabled', mb: 1.5 }} />
              <Typography color="text.secondary">No training images yet</Typography>
              <Typography variant="caption" color="text.disabled" display="block">Images will appear after training completes</Typography>
            </Box>
          ) : (
            <ImageGrid images={info?.artifactImages ?? []} filter={imgFilter} />
          )}
        </>
      )}
    </Box>
  );
};

// ─────────────────────────────────────────────
// MAIN PAGE
// ─────────────────────────────────────────────
interface ModelStorePageProps {
  onBack?: () => void;
  // When set, only shows models linked to this Edge Ai Mimic Diagram project
  // (raw PROJECT_NAME, e.g. "Vision_Ai_detection_Non-Stop") — reached via that
  // diagram's "Models" button. Unset = the full combined registry (default).
  projectFilter?: string;
}
const ModelStorePage: React.FC<ModelStorePageProps> = ({ onBack, projectFilter }) => {
  const theme         = useTheme();
  const isSmallMobile = useMediaQuery(theme.breakpoints.down('sm'));

  const [sessions,     setSessions]     = useState<ModelSession[]>([]);
  const [loading,      setLoading]      = useState(true);
  const [loadingInfos, setLoadingInfos] = useState(false);
  const [error,        setError]        = useState<string | null>(null);
  const [selected,     setSelected]     = useState<ModelSession | null>(null);
  const [activeSessions, setActiveSessions] = useState(0);
  const [userData, setUserData] = useState<any>(null);

  useEffect(() => {
    try {
      // New AI Service API's User object — a single object (not an array),
      // written by saveSession() in lib/aiAuth.ts at login.
      const raw = localStorage.getItem("userData");
      if (raw) {
        setUserData(JSON.parse(raw));
      }
    } catch (e) {
      console.log(e);
    }
  }, []);
  const isSuperadmin = userData?.is_system_admin === true;
  // KNOWN GAP: the new User schema has no department/process field — myProcess
  // is always "" now, so the filter below (line ~1224) will hide every
  // session that has a process set for non-superadmins, until the API
  // exposes an equivalent.
  const myProcess = "";

  // poll status ใน main page ด้วย เพื่อ disable cards
  useEffect(() => {
    const poll = async () => {
      const s = await apiFetchStatus();
      setActiveSessions(s?.active_sessions ?? 0);
    };
    poll();
    const iv = setInterval(poll, 3000);
    return () => clearInterval(iv);
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const tree = await apiFetchTree('runs');
      if (!tree) throw new Error('Cannot connect to server — check NEXT_PUBLIC_API_URL');
      const list = extractSessions(tree);
      setSessions(list);
      setLoading(false);
      if (list.length === 0) return;

      setLoadingInfos(true);
      const detailed = await Promise.all(
        list.map(async (s) => {
          const info = await apiFetchSessionInfo(s.sessionId);
          return { ...s, ...(info ? { info } : { loadError: true }) };
        })
      );
      detailed.sort((a, b) => {
        const ta = a.info?.createdAt ?? 0;
        const tb = b.info?.createdAt ?? 0;
        return tb - ta || b.sessionId.localeCompare(a.sessionId);
      });
      setSessions(detailed);
      setLoadingInfos(false);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Unknown error');
      setLoading(false);
      setLoadingInfos(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  if (selected) {
    return (
      <>
        <DetailView session={selected} onBack={() => setSelected(null)} />
      </>
    );
  }

  // Department scoping: only hide a session when it carries an explicit PROCESS
  // that doesn't match the viewer's own — sessions with no process info (the
  // training backend may not persist/return it yet) stay visible to everyone,
  // same as before this filter existed. Superadmin always sees everything.
  const departmentFiltered = isSuperadmin
    ? sessions
    : sessions.filter((s) => !s.info?.process || s.info.process.trim() === myProcess);

  // Project scoping (from the Edge Ai Mimic Diagram "Models" button) — applies
  // on top of department scoping. Sessions never linked to any project are
  // excluded here (that's the whole point of a project-scoped view).
  const visibleSessions = projectFilter
    ? departmentFiltered.filter((s) => s.info?.project === projectFilter)
    : departmentFiltered;

  const withMetrics = visibleSessions.filter((s) => s.info?.finalMetrics);
  const avgMAP  = withMetrics.length ? withMetrics.reduce((a, s) => a + s.info!.finalMetrics!.mAP50, 0) / withMetrics.length : null;
  const bestMAP = withMetrics.length ? Math.max(...withMetrics.map((s) => s.info!.finalMetrics!.mAP50)) : null;

  // (เอา N session ล่าสุดที่ไม่มี weight = active_sessions ตัว)
  const sortedByDate = [...visibleSessions].sort((a, b) => (b.info?.createdAt ?? 0) - (a.info?.createdAt ?? 0));
  const trainingSessionIds = new Set(
    sortedByDate
      .filter((s) => !s.hasBestPt)
      .slice(0, activeSessions)
      .map((s) => s.sessionId)
  );
  if (loading) return <Loader />;
  return (
    <>
      {/* Header */}
      <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={3} flexWrap="wrap" gap={1.5}>
        <Box>
          <Box display="flex" alignItems="center" gap={1.5} mb={0.3}>
            {onBack && (
              <IconButton
                size="small"
                onClick={onBack}
              >
                <ArrowBackIcon fontSize="small" />
              </IconButton>
            )}
            <Typography
              fontWeight="900"
              variant="h6"
              sx={{ fontSize: { xs: '1.1rem', sm: '1.5rem' }, lineHeight: 1.2 }}
            >
              Machine Learning Model Registry
            </Typography>
            {loadingInfos && <CircularProgress size={16} />}
          </Box>
          {projectFilter && (
            <Typography variant="caption" color="text.secondary">
              Showing models linked to project: <strong>{projectFilter.replace(/_/g, ' ')}</strong>
            </Typography>
          )}
        </Box>
        <Button variant="outlined" size="small" startIcon={<RefreshIcon />}
          onClick={load} disabled={loading || loadingInfos}>
          Refresh
        </Button>
      </Box>
      {!loading && <MetricsLegend />}
      {/* Active training banner */}
      <ActiveTrainingBanner onRefresh={load} />
      {error && (
        <Alert severity="error" sx={{ mb: 2.5, borderRadius: 2 }} onClose={() => setError(null)}>{error}</Alert>
      )}
      <Grid container spacing={2}>
        {loading
          ? Array.from({ length: 4 }).map((_, i) => (
              <Grid
                key={i}
                size={{
                  xs: 12,
                  sm: 6,
                  lg: 4,
                  xl: 3
                }}><CardSkeleton /></Grid>
            ))
          : visibleSessions.length === 0
          ? (
            <Grid size={12}>
              <Box textAlign="center" py={10}>
                <FolderIcon sx={{ fontSize: 60, color: 'warning.main', mb: 2 }} />
                <Typography color="text.secondary">
                  {projectFilter ? 'No models linked to this project yet' : 'No trained models found in runs/'}
                </Typography>
                <Typography variant="caption" color="text.disabled" display="block">
                  {projectFilter
                    ? 'Link a model to this project from the training naming dialog'
                    : 'Train a model and come back to view it here'}
                </Typography>
              </Box>
            </Grid>
          )
          : visibleSessions.map((s, i) => (
              <Grid
                key={s.sessionId}
                size={{
                  xs: 12,
                  sm: 6,
                  lg: 4,
                  xl: 3
                }}>
                <SessionCard
                  session={s} index={i}
                  loadingInfo={loadingInfos && !s.info}
                  onClick={() => setSelected(s)}
                  isTraining={trainingSessionIds.has(s.sessionId)}
                  onDelete={(id) => setSessions((prev) => prev.filter((x) => x.sessionId !== id))}
                  onRename={(id, newName) => setSessions((prev) => prev.map((x) =>
                    x.sessionId === id && x.info ? { ...x, info: { ...x.info, modelName: newName } } : x
                  ))}
                />
              </Grid>
            ))
        }
      </Grid>
    </>
  );
};

export default ModelStorePage;
