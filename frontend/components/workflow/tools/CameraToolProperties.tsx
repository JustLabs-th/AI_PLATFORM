'use client';

import React, { useEffect, useMemo } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import CropFreeIcon from '@mui/icons-material/CropFree';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import RefreshIcon from '@mui/icons-material/Refresh';
import UndoIcon from '@mui/icons-material/Undo';
import DeleteIcon from '@mui/icons-material/Delete';
import { ToolPropertyEditorProps } from './types';
import { SecretBindingInput } from './SecretBindingInput';
import { useCameraLivePreview } from '@/app/hooks/useCameraLivePreview';

export interface CameraZone {
  id: string;
  name: string;
  color?: string;
  polygon: number[][]; // [[x1, y1], [x2, y2], ...]
  min_dwell_sec?: number;
  trigger_mode?: 'entry' | 'occupancy';
}

const ZONE_COLORS = ['#ef4444', '#10b981', '#3b82f6', '#f59e0b', '#8b5cf6', '#ec4899'];

export const CameraToolProperties: React.FC<ToolPropertyEditorProps> = ({
  nodeKey,
  config,
  onChange,
  errors,
  projectKey,
  edges,
  edgeDetail,
  isLoadingEdge = false,
}) => {
  const safeConfig = config || {};
  const safeEdges = Array.isArray(edges) ? edges : [];
  const safeErrors = errors || {};
  const mode = safeConfig.connection_mode || 'edge_camera';
  const camerasList = Array.isArray(edgeDetail?.cameras) ? edgeDetail.cameras : [];
  const zones: CameraZone[] = Array.isArray(safeConfig.zones) ? safeConfig.zones : [];

  const cameraKeyLabel = safeConfig.camera_key || safeConfig.rtsp_url || nodeKey;

  // Live preview for the ROI drawer's frame canvas — only resolvable in
  // edge_camera mode, where camera_key maps to a real registered Edge
  // camera. direct_rtsp has no camera_id in this system (it's an
  // author-supplied URL, not a registered camera), so there's nothing to
  // start a Live Preview session against; zones there are still fully
  // drawable, just without a visual reference frame.
  const liveCameraId = useMemo(() => {
    if (mode !== 'edge_camera' || !safeConfig.camera_key) return '';
    const match = camerasList.find((c: any) => c.camera_key === safeConfig.camera_key);
    return match?.id || '';
  }, [mode, safeConfig.camera_key, camerasList]);

  const { previewState, previewError, mediaStream, startLive, stopLive } = useCameraLivePreview(projectKey);

  useEffect(() => {
    if (liveCameraId) void startLive(liveCameraId);
    else void stopLive('idle');
    // startLive/stopLive intentionally excluded — they're stable across a
    // given projectKey (see useCameraLivePreview) and including them would
    // re-run this effect on every render of the hook's own internal state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveCameraId]);

  const setField = (field: string, value: any) => {
    onChange({
      ...safeConfig,
      [field]: value,
    });
  };

  const addZone = () => {
    const zoneIndex = zones.length + 1;
    const newZone: CameraZone = {
      id: `zone-${crypto.randomUUID().slice(0, 8)}`,
      name: `Zone ${zoneIndex}`,
      color: ZONE_COLORS[(zoneIndex - 1) % ZONE_COLORS.length],
      polygon: [
        [0.1, 0.1],
        [0.9, 0.1],
        [0.9, 0.9],
        [0.1, 0.9],
      ],
      min_dwell_sec: 1.0,
      trigger_mode: 'entry',
    };
    setField('zones', [...zones, newZone]);
  };

  const updateZone = (index: number, updated: CameraZone) => {
    const newZones = [...zones];
    newZones[index] = updated;
    setField('zones', newZones);
  };

  const removeZone = (index: number) => {
    const newZones = zones.filter((_, i) => i !== index);
    setField('zones', newZones);
  };

  // Add a point on canvas click for a specific zone
  const handleCanvasClick = (idx: number, e: React.MouseEvent<HTMLDivElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - bounds.left) / bounds.width) * 1000) / 1000;
    const y = Math.round(((e.clientY - bounds.top) / bounds.height) * 1000) / 1000;
    const clampedX = Math.max(0, Math.min(1, x));
    const clampedY = Math.max(0, Math.min(1, y));

    const zone = zones[idx];
    const currentPolygon = Array.isArray(zone.polygon) ? zone.polygon : [];
    updateZone(idx, {
      ...zone,
      polygon: [...currentPolygon, [clampedX, clampedY]],
    });
  };

  const handleUndoZonePoint = (idx: number) => {
    const zone = zones[idx];
    const currentPolygon = Array.isArray(zone.polygon) ? zone.polygon : [];
    if (currentPolygon.length === 0) return;
    updateZone(idx, {
      ...zone,
      polygon: currentPolygon.slice(0, -1),
    });
  };

  const handleClearZonePolygon = (idx: number) => {
    const zone = zones[idx];
    updateZone(idx, {
      ...zone,
      polygon: [],
    });
  };

  const handlePresetFullBox = (idx: number) => {
    const zone = zones[idx];
    updateZone(idx, {
      ...zone,
      polygon: [
        [0.1, 0.1],
        [0.9, 0.1],
        [0.9, 0.9],
        [0.1, 0.9],
      ],
    });
  };

  const handlePresetCenterROI = (idx: number) => {
    const zone = zones[idx];
    updateZone(idx, {
      ...zone,
      polygon: [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.75, 0.75],
        [0.25, 0.75],
      ],
    });
  };

  return (
    <Stack gap={2} sx={{ pt: 0.5 }}>
      <Alert severity="info">
        Configure camera connection, then click on the camera frame canvas to draw interactive Multi-Zone ROI polygons.
      </Alert>

      <TextField
        select
        size="small"
        label="Connection Mode"
        value={mode}
        onChange={(e) => setField('connection_mode', e.target.value)}
      >
        <MenuItem value="edge_camera">Edge Camera (Heartbeat Binding)</MenuItem>
        <MenuItem value="direct_rtsp">Direct RTSP Stream</MenuItem>
      </TextField>

      {mode === 'direct_rtsp' ? (
        <>
          <SecretBindingInput
            label="RTSP URL"
            value={safeConfig.rtsp_url || ''}
            onChange={(val) => setField('rtsp_url', val)}
            error={safeErrors.rtsp_url}
            placeholder="rtsp://192.168.1.100:554/stream"
            helperText="Use ${SECRET_KEY} format for embedded camera credentials."
            required
          />
          <Alert severity="warning">
            Plaintext credentials are blocked. Use ${'{CAMERA_USER}'}:${'{CAMERA_PASSWORD}'} bindings or bind the complete URL.
          </Alert>
        </>
      ) : (
        <>
          <TextField
            select
            size="small"
            label="Edge Device"
            required
            value={safeConfig.edge_id || ''}
            onChange={(e) => {
              onChange({
                ...safeConfig,
                edge_id: e.target.value,
                camera_key: '',
              });
            }}
            error={Boolean(safeErrors.edge_id)}
            helperText={safeErrors.edge_id || 'Select the Edge device connected to the camera network.'}
            disabled={isLoadingEdge && safeEdges.length === 0}
          >
            {safeEdges.map((edge) => (
              <MenuItem key={edge.id} value={edge.id}>
                {(edge as any).display_name || edge.name || edge.edge_key} · {(edge as any).status || 'online'}
              </MenuItem>
            ))}
          </TextField>

          <TextField
            select
            size="small"
            label="Camera Key"
            required
            value={safeConfig.camera_key || ''}
            onChange={(e) => setField('camera_key', e.target.value)}
            error={Boolean(safeErrors.camera_key)}
            helperText={
              safeErrors.camera_key ||
              (!safeConfig.edge_id
                ? 'Select an Edge device first.'
                : camerasList.length === 0
                ? 'No cameras reported by selected Edge.'
                : 'Camera key from Edge heartbeat.')
            }
            disabled={!safeConfig.edge_id || isLoadingEdge}
          >
            {camerasList
              .filter((c: any) => c && c.enabled !== false)
              .map((c: any) => (
                <MenuItem key={c.id || c.camera_key} value={c.camera_key}>
                  {c.camera_key} {c.name ? `(${c.name})` : ''} · {c.status || 'unknown'}
                </MenuItem>
              ))}
          </TextField>

          <TextField
            size="small"
            label="Logical Binding Key"
            value={nodeKey}
            InputProps={{ readOnly: true }}
            helperText="Stable identifier used in Python code blocks."
          />
        </>
      )}

      <Stack direction="row" gap={1}>
        <TextField
          select
          fullWidth
          size="small"
          label="RTSP Transport Protocol"
          value={safeConfig.transport || 'tcp'}
          onChange={(e) => setField('transport', e.target.value)}
        >
          <MenuItem value="tcp">TCP (Reliable, recommended)</MenuItem>
          <MenuItem value="udp">UDP (Low latency)</MenuItem>
        </TextField>

        <TextField
          fullWidth
          size="small"
          label="Reconnect Delay (sec)"
          type="number"
          value={safeConfig.reconnect_delay_sec ?? 3}
          onChange={(e) => setField('reconnect_delay_sec', Math.max(0, Number(e.target.value) || 0))}
          inputProps={{ min: 0, max: 300 }}
        />
      </Stack>

      {/* ── Interactive Multi-Zone & ROI Drawer ──────────────────────────────── */}
      <Box sx={{ pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1.5}>
          <Box display="flex" alignItems="center" gap={1}>
            <CropFreeIcon color="primary" fontSize="small" />
            <Typography fontWeight={800} fontSize={13}>
              Camera Detection Zones &amp; ROIs ({zones.length})
            </Typography>
          </Box>
          <Button
            size="small"
            variant="contained"
            startIcon={<AddIcon />}
            onClick={addZone}
          >
            Add Zone
          </Button>
        </Stack>

        {mode === 'edge_camera' && !liveCameraId && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            Select an Edge and Camera above to load a live frame for drawing zones.
          </Alert>
        )}
        {mode === 'edge_camera' && liveCameraId && previewState === 'error' && (
          <Alert
            severity="warning"
            sx={{ mb: 1.5 }}
            action={
              <Button size="small" startIcon={<RefreshIcon />} onClick={() => void startLive(liveCameraId)}>
                Retry
              </Button>
            }
          >
            {previewError || 'Live preview unavailable.'} Zones can still be drawn using the grid below.
          </Alert>
        )}
        {mode === 'direct_rtsp' && (
          <Alert severity="info" sx={{ mb: 1.5 }}>
            Live preview isn&apos;t available for Direct RTSP mode. Draw zones on the grid using normalized
            coordinates.
          </Alert>
        )}

        {zones.length === 0 ? (
          <Paper variant="outlined" sx={{ p: 2.5, textAlign: 'center', bgcolor: 'background.default' }}>
            <Typography variant="body2" color="text.secondary" mb={1}>
              No detection zones configured for this camera. Click &quot;Add Zone&quot; to draw ROI polygons on the live camera frame canvas.
            </Typography>
            <Button size="small" variant="outlined" startIcon={<AddIcon />} onClick={addZone}>
              Add First Zone
            </Button>
          </Paper>
        ) : (
          <Stack gap={2}>
            {zones.map((zone, idx) => {
              const polygon: number[][] = Array.isArray(zone.polygon) ? zone.polygon : [];
              const svgPointsStr = polygon.map(([x, y]) => `${x * 100},${y * 100}`).join(' ');
              const zoneColor = zone.color || ZONE_COLORS[idx % ZONE_COLORS.length];

              return (
                <Paper key={zone.id || idx} variant="outlined" sx={{ p: 1.5, position: 'relative' }}>
                  {/* Zone Header Controls */}
                  <Stack direction="row" alignItems="center" gap={1} mb={1.5}>
                    <Box
                      sx={{
                        width: 14,
                        height: 14,
                        borderRadius: '50%',
                        bgcolor: zoneColor,
                        flexShrink: 0,
                      }}
                    />
                    <TextField
                      size="small"
                      label="Zone Name"
                      value={zone.name}
                      onChange={(e) => updateZone(idx, { ...zone, name: e.target.value })}
                      sx={{ flex: 1 }}
                    />
                    <TextField
                      size="small"
                      label="Dwell (sec)"
                      type="number"
                      value={zone.min_dwell_sec ?? 1.0}
                      onChange={(e) => updateZone(idx, { ...zone, min_dwell_sec: Math.max(0, Number(e.target.value) || 0) })}
                      inputProps={{ min: 0, max: 3600, step: 0.5 }}
                      sx={{ width: 110 }}
                    />
                    <TextField
                      select
                      size="small"
                      label="Trigger"
                      value={zone.trigger_mode || 'entry'}
                      onChange={(e) => updateZone(idx, { ...zone, trigger_mode: e.target.value as 'entry' | 'occupancy' })}
                      sx={{ width: 150 }}
                    >
                      <MenuItem value="entry">Zone entry</MenuItem>
                      <MenuItem value="occupancy">Present in ROI</MenuItem>
                    </TextField>
                    <IconButton size="small" color="error" onClick={() => removeZone(idx)}>
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Stack>

                  {/* Canvas Header Controls */}
                  <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
                    <Typography fontSize={11} color="text.secondary" fontWeight={700}>
                      Click on the camera frame canvas to draw ROI polygon points ({polygon.length} points):
                    </Typography>
                    <Stack direction="row" gap={0.5}>
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<UndoIcon />}
                        onClick={() => handleUndoZonePoint(idx)}
                        disabled={polygon.length === 0}
                        sx={{ fontSize: 10, px: 1, py: 0.2 }}
                      >
                        Undo
                      </Button>
                      <Button
                        size="small"
                        color="error"
                        variant="outlined"
                        startIcon={<DeleteIcon />}
                        onClick={() => handleClearZonePolygon(idx)}
                        disabled={polygon.length === 0}
                        sx={{ fontSize: 10, px: 1, py: 0.2 }}
                      >
                        Clear
                      </Button>
                    </Stack>
                  </Stack>

                  {/* ── Interactive Camera Frame Canvas ────────────────────── */}
                  <Box
                    onClick={(e) => handleCanvasClick(idx, e)}
                    sx={{
                      position: 'relative',
                      // Let a real frame establish the canvas's intrinsic aspect
                      // ratio. It stays at its natural size when space permits and
                      // scales down uniformly on narrower responsive layouts.
                      width: mediaStream ? 'fit-content' : '100%',
                      maxWidth: '100%',
                      aspectRatio: mediaStream ? 'auto' : '16/9',
                      bgcolor: '#0f172a',
                      borderRadius: 1,
                      overflow: 'hidden',
                      cursor: 'crosshair',
                      border: '2px solid',
                      borderColor: zoneColor,
                      userSelect: 'none',
                    }}
                  >
                    {/* Live Camera Frame (edge_camera mode) — falls back to a
                        decorative dot grid when no frame is available yet
                        (loading, offline, or direct_rtsp mode with nothing
                        to preview) so the canvas is never a blank box. */}
                    {mediaStream ? (
                      <Box
                        component="video"
                        ref={(element: HTMLVideoElement | null) => {
                          if (element && element.srcObject !== mediaStream) element.srcObject = mediaStream;
                        }}
                        autoPlay
                        playsInline
                        muted
                        sx={{
                          display: 'block',
                          width: 'auto',
                          height: 'auto',
                          maxWidth: '100%',
                        }}
                      />
                    ) : (
                      <Box
                        sx={{
                          position: 'absolute',
                          inset: 0,
                          backgroundImage: 'radial-gradient(#334155 1px, transparent 1px)',
                          backgroundSize: '20px 20px',
                          opacity: 0.6,
                        }}
                      />
                    )}
                    {!mediaStream && mode === 'edge_camera' && liveCameraId && previewState !== 'error' && (
                      <Box
                        sx={{
                          position: 'absolute',
                          inset: 0,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <CircularProgress size={22} sx={{ color: '#fff' }} />
                      </Box>
                    )}

                    {/* Camera Info Watermark Overlay */}
                    <Box
                      sx={{
                        position: 'absolute',
                        top: 8,
                        left: 8,
                        bgcolor: 'rgba(15, 23, 42, 0.8)',
                        color: '#fff',
                        px: 1,
                        py: 0.5,
                        borderRadius: 1,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 1,
                      }}
                    >
                      <CameraAltIcon sx={{ fontSize: 14, color: zoneColor }} />
                      <Typography fontSize={10} fontFamily="monospace" fontWeight={700}>
                        {cameraKeyLabel} · {zone.name}
                      </Typography>
                    </Box>

                    {/* SVG Layer for ROI Polygon */}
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
                      {/* Polygon Fill and Stroke */}
                      {polygon.length > 0 && (
                        <polygon
                          points={svgPointsStr}
                          fill={`${zoneColor}26`}
                          stroke={zoneColor}
                          strokeWidth="0.5"
                          vectorEffect="non-scaling-stroke"
                          strokeDasharray={polygon.length < 3 ? '1.5 1.5' : undefined}
                        />
                      )}

                      {/* Vertex Points & Labels */}
                      {polygon.map(([x, y], pIdx) => (
                        <g key={`pt-${idx}-${pIdx}`}>
                          <circle
                            cx={x * 100}
                            cy={y * 100}
                            r="1.4"
                            fill={zoneColor}
                            stroke="#ffffff"
                            strokeWidth="0.35"
                            vectorEffect="non-scaling-stroke"
                          />
                          <text
                            x={x * 100 + 1.8}
                            y={y * 100 - 1.8}
                            fill="#ffffff"
                            fontSize="2.6"
                            fontWeight="bold"
                            paintOrder="stroke"
                            stroke="#00000099"
                            strokeWidth="0.5"
                          >
                            {pIdx + 1}
                          </text>
                        </g>
                      ))}
                    </svg>
                  </Box>

                  {/* Preset Buttons & Points Chips */}
                  <Stack direction="row" justifyContent="space-between" alignItems="center" mt={1} flexWrap="wrap" gap={1}>
                    <Stack direction="row" gap={0.5}>
                      <Button size="small" variant="text" onClick={() => handlePresetFullBox(idx)} sx={{ fontSize: 10 }}>
                        Preset: Full Box
                      </Button>
                      <Button size="small" variant="text" onClick={() => handlePresetCenterROI(idx)} sx={{ fontSize: 10 }}>
                        Preset: Center ROI
                      </Button>
                    </Stack>
                    <Typography variant="caption" color="text.secondary" fontSize={10}>
                      {polygon.length >= 3 ? 'Valid Polygon ROI' : 'Click to add at least 3 points'}
                    </Typography>
                  </Stack>

                  {/* Polygon Coordinates Chips */}
                  {polygon.length > 0 && (
                    <Box sx={{ mt: 0.75, display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                      {polygon.map(([x, y], pIdx) => (
                        <Chip
                          key={`chip-${idx}-${pIdx}`}
                          size="small"
                          label={`#${pIdx + 1}: (${x}, ${y})`}
                          onDelete={() => {
                            const next = polygon.filter((_, i) => i !== pIdx);
                            updateZone(idx, { ...zone, polygon: next });
                          }}
                          sx={{ fontFamily: 'monospace', fontSize: 9.5, height: 20 }}
                        />
                      ))}
                    </Box>
                  )}
                </Paper>
              );
            })}
          </Stack>
        )}
      </Box>
    </Stack>
  );
};
