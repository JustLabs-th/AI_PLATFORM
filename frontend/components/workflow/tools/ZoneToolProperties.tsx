'use client';

import React, { useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import RefreshIcon from '@mui/icons-material/Refresh';
import UndoIcon from '@mui/icons-material/Undo';
import DeleteIcon from '@mui/icons-material/Delete';
import CropFreeIcon from '@mui/icons-material/CropFree';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { ToolPropertyEditorProps } from './types';

export const ZoneToolProperties: React.FC<ToolPropertyEditorProps> = ({
  config,
  onChange,
  errors,
  workflowNodes = [],
  workflowEdges = [],
  nodeKey,
}) => {
  const safeConfig = config || {};
  const safeErrors = errors || {};

  // 1. Find camera nodes in the workflow definition
  const cameraNodes = useMemo(() => {
    return workflowNodes.filter(
      (n) => n.data?.kind === 'tool' && String(n.data?.toolType || '').toLowerCase().includes('camera')
    );
  }, [workflowNodes]);

  // 2. Find connected camera node via edges
  const connectedCameraNode = useMemo(() => {
    // Find edge where source is camera and target is this zone, or target is camera and source is this zone
    const edge = workflowEdges.find(
      (e) =>
        (e.target === nodeKey && cameraNodes.some((c) => c.id === e.source || c.data?.nodeKey === e.source)) ||
        (e.source === nodeKey && cameraNodes.some((c) => c.id === e.target || c.data?.nodeKey === e.target))
    );
    if (!edge) return null;
    const camId = cameraNodes.some((c) => c.id === edge.source) ? edge.source : edge.target;
    return cameraNodes.find((c) => c.id === camId || c.data?.nodeKey === camId) || null;
  }, [workflowNodes, workflowEdges, cameraNodes, nodeKey]);

  // Selected camera: connected camera or manual override
  const selectedCameraId = safeConfig.camera_node_id || connectedCameraNode?.id || cameraNodes[0]?.id || '';
  const activeCameraNode = cameraNodes.find((c) => c.id === selectedCameraId) || connectedCameraNode;

  // Extract camera configuration details
  const cameraConfig = activeCameraNode?.data?.config || {};
  const cameraName = activeCameraNode?.data?.label || activeCameraNode?.data?.nodeKey || 'Camera';
  const rtspUrl = cameraConfig.rtsp_url || cameraConfig.camera_key || '';

  // Polygon points (normalized 0.0 to 1.0)
  const polygonPoints: [number, number][] = useMemo(() => {
    if (Array.isArray(safeConfig.polygon)) return safeConfig.polygon;
    try {
      if (typeof safeConfig.polygon === 'string') return JSON.parse(safeConfig.polygon);
    } catch {
      // fallback
    }
    return [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.9, 0.9],
      [0.1, 0.9],
    ];
  }, [safeConfig.polygon]);

  const [activeDrawMode, setActiveDrawMode] = useState<boolean>(true);

  const setField = (field: string, value: any) => {
    onChange({
      ...safeConfig,
      [field]: value,
    });
  };

  // Add a point on canvas click
  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!activeDrawMode) return;
    const bounds = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - bounds.left) / bounds.width) * 1000) / 1000;
    const y = Math.round(((e.clientY - bounds.top) / bounds.height) * 1000) / 1000;
    const clampedX = Math.max(0, Math.min(1, x));
    const clampedY = Math.max(0, Math.min(1, y));

    setField('polygon', [...polygonPoints, [clampedX, clampedY]]);
  };

  const handleUndoPoint = () => {
    if (polygonPoints.length === 0) return;
    setField('polygon', polygonPoints.slice(0, -1));
  };

  const handleClearPolygon = () => {
    setField('polygon', []);
  };

  const handlePresetFullBox = () => {
    setField('polygon', [
      [0.1, 0.1],
      [0.9, 0.1],
      [0.9, 0.9],
      [0.1, 0.9],
    ]);
  };

  const handlePresetTopHalf = () => {
    setField('polygon', [
      [0.0, 0.0],
      [1.0, 0.0],
      [1.0, 0.5],
      [0.0, 0.5],
    ]);
  };

  // Generate SVG polygon points string for 100x100 viewbox
  const svgPointsStr = polygonPoints.map(([x, y]) => `${x * 100},${y * 100}`).join(' ');

  return (
    <Stack gap={2} sx={{ pt: 0.5 }}>
      {/* ── Camera Connection Status Banner ───────────────────────────────── */}
      {connectedCameraNode ? (
        <Alert severity="success" icon={<CheckCircleIcon />}>
          Connected to Camera Node: <strong>{cameraName}</strong> ({cameraConfig.connection_mode === 'direct_rtsp' ? 'Direct RTSP' : 'Edge Camera'})
        </Alert>
      ) : (
        <Alert severity="warning">
          Connect this Zone node to a Camera node on the canvas (or select one below) to fetch live frames and draw ROI polygons.
        </Alert>
      )}

      {/* ── Camera Selector (if multiple cameras exist) ───────────────────── */}
      {cameraNodes.length > 0 && (
        <TextField
          select
          size="small"
          label="Target Camera Node"
          value={selectedCameraId}
          onChange={(e) => setField('camera_node_id', e.target.value)}
          helperText="Select which camera's frame stream this Zone filters."
        >
          {cameraNodes.map((cam) => (
            <MenuItem key={cam.id} value={cam.id}>
              <Box display="flex" alignItems="center" gap={1}>
                <CameraAltIcon fontSize="small" color="primary" />
                <Typography fontSize={13} fontWeight={700}>
                  {cam.data?.label || cam.id}
                </Typography>
                <Typography fontSize={11} color="text.secondary">
                  ({cam.data?.nodeKey || cam.id})
                </Typography>
              </Box>
            </MenuItem>
          ))}
        </TextField>
      )}

      {/* ── Basic Zone Metadata ───────────────────────────────────────────── */}
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5}>
        <TextField
          fullWidth
          size="small"
          label="Zone / ROI Name"
          value={safeConfig.zone_name || 'Zone 1'}
          onChange={(e) => setField('zone_name', e.target.value)}
          error={Boolean(safeErrors.zone_name)}
          placeholder="Danger Zone 1"
          helperText="Name identifier for Python code"
          required
        />
        <TextField
          size="small"
          label="Min Dwell (sec)"
          type="number"
          value={safeConfig.min_dwell_sec ?? 2.0}
          onChange={(e) => setField('min_dwell_sec', Math.max(0, Number(e.target.value) || 0))}
          inputProps={{ min: 0, max: 3600, step: 0.5 }}
          sx={{ width: { sm: 150 } }}
          helperText="Dwell time trigger"
        />
      </Stack>

      {/* ── Interactive Frame & ROI Polygon Drawer Canvas ─────────────────── */}
      <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'background.default' }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
          <Box display="flex" alignItems="center" gap={1}>
            <CropFreeIcon color="primary" fontSize="small" />
            <Typography fontWeight={800} fontSize={13}>
              Interactive ROI Polygon Drawer ({polygonPoints.length} points)
            </Typography>
          </Box>
          <Stack direction="row" gap={0.5}>
            <Button size="small" variant="outlined" startIcon={<UndoIcon />} onClick={handleUndoPoint} disabled={polygonPoints.length === 0}>
              Undo
            </Button>
            <Button size="small" color="error" variant="outlined" startIcon={<DeleteIcon />} onClick={handleClearPolygon} disabled={polygonPoints.length === 0}>
              Clear
            </Button>
          </Stack>
        </Stack>

        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
          Click anywhere on the camera frame canvas below to add polygon vertex points.
        </Typography>

        {/* ── Camera Canvas Viewport ───────────────────────────────────────── */}
        <Box
          onClick={handleCanvasClick}
          sx={{
            position: 'relative',
            width: '100%',
            aspectRatio: '16/9',
            maxHeight: 280,
            bgcolor: '#0f172a',
            borderRadius: 1,
            overflow: 'hidden',
            cursor: 'crosshair',
            border: '2px solid',
            borderColor: activeDrawMode ? 'primary.main' : 'divider',
            userSelect: 'none',
          }}
        >
          {/* Synthetic camera grid background */}
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              backgroundImage: 'radial-gradient(#334155 1px, transparent 1px)',
              backgroundSize: '20px 20px',
              opacity: 0.6,
            }}
          />

          {/* Camera Info Watermark Overlay */}
          <Box
            sx={{
              position: 'absolute',
              top: 8,
              left: 8,
              bgcolor: 'rgba(15, 23, 42, 0.75)',
              color: '#fff',
              px: 1,
              py: 0.5,
              borderRadius: 1,
              display: 'flex',
              alignItems: 'center',
              gap: 1,
            }}
          >
            <CameraAltIcon sx={{ fontSize: 14, color: '#10b981' }} />
            <Typography fontSize={10} fontFamily="monospace" fontWeight={700}>
              {cameraName} {rtspUrl ? `· ${rtspUrl}` : ''}
            </Typography>
          </Box>

          {/* SVG Overlay for Polygon Lines, Fills, and Vertex Points */}
          <svg
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none',
            }}
          >
            {/* Polygon Area Fill & Border */}
            {polygonPoints.length > 0 && (
              <polygon
                points={svgPointsStr}
                fill="rgba(16, 185, 129, 0.25)"
                stroke="#10b981"
                strokeWidth="1.2"
                strokeDasharray={polygonPoints.length < 3 ? '2 2' : undefined}
              />
            )}

            {/* Vertex Point Circles */}
            {polygonPoints.map(([x, y], idx) => (
              <g key={`pt-${idx}`}>
                <circle
                  cx={x * 100}
                  cy={y * 100}
                  r="2.5"
                  fill="#10b981"
                  stroke="#ffffff"
                  strokeWidth="0.8"
                />
                <text
                  x={x * 100 + 3}
                  y={y * 100 - 3}
                  fill="#ffffff"
                  fontSize="4"
                  fontWeight="bold"
                >
                  {idx + 1}
                </text>
              </g>
            ))}
          </svg>
        </Box>

        {/* ── Preset Shape Actions & Point Chips ───────────────────────────── */}
        <Stack direction="row" justifyContent="space-between" alignItems="center" mt={1.5} flexWrap="wrap" gap={1}>
          <Stack direction="row" gap={0.5}>
            <Button size="small" variant="text" onClick={handlePresetFullBox}>
              Preset: Full Box
            </Button>
            <Button size="small" variant="text" onClick={handlePresetTopHalf}>
              Preset: Top Half
            </Button>
          </Stack>
          <Typography variant="caption" color="text.secondary">
            {polygonPoints.length >= 3 ? 'Valid Polygon' : 'Add at least 3 points for a valid ROI polygon'}
          </Typography>
        </Stack>

        {/* ── Points List Chips ───────────────────────────────────────────── */}
        {polygonPoints.length > 0 && (
          <Box sx={{ mt: 1, display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
            {polygonPoints.map(([x, y], idx) => (
              <Chip
                key={`chip-${idx}`}
                size="small"
                label={`#${idx + 1}: (${x}, ${y})`}
                onDelete={() => {
                  const next = polygonPoints.filter((_, i) => i !== idx);
                  setField('polygon', next);
                }}
                sx={{ fontFamily: 'monospace', fontSize: 10 }}
              />
            ))}
          </Box>
        )}
      </Paper>

      {/* Raw JSON Fallback Editor */}
      <TextField
        size="small"
        label="Raw Polygon JSON Coordinates"
        multiline
        minRows={2}
        value={JSON.stringify(polygonPoints)}
        onChange={(e) => {
          try {
            setField('polygon', JSON.parse(e.target.value));
          } catch {
            // raw
          }
        }}
        helperText="Normalized [[x1,y1],[x2,y2],...] (values 0.0 to 1.0)"
      />
    </Stack>
  );
};
