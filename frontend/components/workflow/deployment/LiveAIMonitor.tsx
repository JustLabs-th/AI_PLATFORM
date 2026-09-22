'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, MenuItem, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import StopIcon from '@mui/icons-material/Stop';
import { useCameraLivePreview } from '@/app/hooks/useCameraLivePreview';
import type { LiveOverlayZone } from '@/lib/cameraCaptureApi';
import type { EdgeCamera, WorkflowDeployment, WorkflowEdge, WorkflowVersion } from '@/lib/workflowApi';

type PreviewMode = 'raw' | 'ai';

function definitionOf(version?: WorkflowVersion): Record<string, any> {
  const value = version?.definition_json;
  if (!value) return {};
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return {}; }
  }
  return value as Record<string, any>;
}

function cameraKeys(version?: WorkflowVersion): string[] {
  const nodes = Array.isArray(definitionOf(version).nodes) ? definitionOf(version).nodes : [];
  return Array.from(new Set(nodes
    .filter((node: any) => (node?.data?.toolType || node?.type) === 'camera')
    .map((node: any) => String(node?.data?.config?.camera_key || ''))
    .filter(Boolean)));
}

function configuredZones(version: WorkflowVersion | undefined, cameraKey: string): LiveOverlayZone[] {
  if (!cameraKey) return [];
  const nodes = Array.isArray(definitionOf(version).nodes) ? definitionOf(version).nodes : [];
  const camera = nodes.find((node: any) =>
    (node?.data?.toolType || node?.type) === 'camera'
    && String(node?.data?.config?.camera_key || '') === cameraKey);
  const zones = Array.isArray(camera?.data?.config?.zones) ? camera.data.config.zones : [];
  return zones.flatMap((zone: any, index: number) => {
    const polygon = Array.isArray(zone?.polygon)
      ? zone.polygon.flatMap((point: any) => {
        if (!Array.isArray(point) || point.length < 2) return [];
        const x = Number(point[0]);
        const y = Number(point[1]);
        return Number.isFinite(x) && Number.isFinite(y) ? [{ x, y }] : [];
      })
      : [];
    if (polygon.length < 3) return [];
    return [{
      id: String(zone?.id || `zone-${index + 1}`),
      name: String(zone?.name || `Zone ${index + 1}`),
      polygon,
    }];
  });
}

export default function LiveAIMonitor({ projectKey, deployment, version, edge }: {
  projectKey: string;
  deployment: WorkflowDeployment;
  version?: WorkflowVersion;
  edge?: WorkflowEdge;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [mode, setMode] = useState<PreviewMode>('ai');
  const [cameraId, setCameraId] = useState('');
  const [aspectRatio, setAspectRatio] = useState(16 / 9);
  const preview = useCameraLivePreview(projectKey);
  const { stopLive } = preview;
  const keys = useMemo(() => cameraKeys(version), [version]);
  const cameras = useMemo(() => ((edge?.cameras || []) as EdgeCamera[])
    .filter((camera) => camera.enabled && (keys.length === 0 || keys.includes(camera.camera_key))), [edge, keys]);
  const selectedCameraKey = cameras.find((camera) => camera.id === cameraId)?.camera_key || '';
  const workflowZones = useMemo(
    () => configuredZones(version, selectedCameraKey),
    [version, selectedCameraKey],
  );

  useEffect(() => {
    setCameraId((current) => cameras.some((camera) => camera.id === current) ? current : cameras[0]?.id || '');
  }, [cameras]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = preview.mediaStream;
  }, [preview.mediaStream]);

  useEffect(() => () => { void stopLive('idle'); }, [stopLive]);

  const busy = preview.previewState === 'connecting' || preview.previewState === 'live' || preview.previewState === 'reconnecting';
  const objects = mode === 'ai' ? preview.overlay?.objects || [] : [];
  // Zones are immutable deployment configuration, so render them immediately
  // from the published Workflow version. Runtime metadata remains a fallback
  // for older versions whose definition did not retain camera polygons.
  const zones = mode === 'ai'
    ? (workflowZones.length > 0 ? workflowZones : preview.overlay?.zones || [])
    : [];

  return (
    <Paper variant="outlined" sx={{ mt: 2, p: 2 }}>
      <Stack gap={1.5}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={1}>
          <Box>
            <Typography fontWeight={800}>Live AI Monitor</Typography>
            <Typography variant="caption" color="text.secondary">WebRTC video direct from Edge with DeepStream overlay metadata.</Typography>
          </Box>
          <Stack direction="row" gap={1} alignItems="center">
            <Chip size="small" color={preview.previewState === 'live' ? 'success' : 'default'} label={preview.previewState} />
            {mode === 'ai' && <Chip size="small" variant="outlined" label={`${objects.length} objects`} />}
          </Stack>
        </Stack>

        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
          <TextField select size="small" label="Camera" value={cameraId} onChange={(event) => setCameraId(event.target.value)} disabled={busy} sx={{ minWidth: 240 }}>
            {cameras.map((camera) => <MenuItem key={camera.id} value={camera.id}>{camera.camera_key}</MenuItem>)}
          </TextField>
          <ToggleButtonGroup exclusive size="small" value={mode} onChange={(_, value) => { if (value) setMode(value); }} disabled={busy}>
            <ToggleButton value="raw">Raw</ToggleButton>
            <ToggleButton value="ai">AI Overlay</ToggleButton>
          </ToggleButtonGroup>
          {busy ? (
            <Button color="error" variant="outlined" startIcon={<StopIcon />} onClick={() => void preview.stopLive('stopped')}>Stop</Button>
          ) : (
            <Button variant="contained" startIcon={<PlayArrowIcon />} disabled={!cameraId || deployment.status !== 'running'}
              onClick={() => void preview.startLive(cameraId, { mode, deploymentId: mode === 'ai' ? deployment.id : undefined })}>Start</Button>
          )}
        </Stack>

        {cameras.length === 0 && <Alert severity="warning">No camera from this Workflow is currently reported by the selected Edge.</Alert>}
        {preview.previewState === 'error' && <Alert severity="error">{preview.previewError}</Alert>}

        <Box sx={{ bgcolor: '#05070a', minHeight: 320, borderRadius: 1.5, display: 'grid', placeItems: 'center', overflow: 'hidden' }}>
          {preview.mediaStream ? (
            <Box sx={{
              width: '100%',
              // A definite full width plus maxHeight distorted wide screens:
              // CSS clamped only the height and stretched the video/SVG. Cap
              // width from the real camera ratio instead, so both dimensions
              // always scale together and normalized ROI coordinates remain
              // identical to the zone editor.
              maxWidth: `${Math.round(620 * aspectRatio)}px`,
              aspectRatio,
              position: 'relative',
            }}>
              <Box component="video" ref={videoRef} autoPlay muted playsInline onLoadedMetadata={(event: any) => {
                const video = event.currentTarget as HTMLVideoElement;
                if (video.videoWidth && video.videoHeight) setAspectRatio(video.videoWidth / video.videoHeight);
              }} sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'fill' }} />
              {mode === 'ai' && (
                <Box component="svg" viewBox="0 0 1 1" preserveAspectRatio="none" sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}>
                  {zones.map((zone) => <polygon key={zone.id} points={zone.polygon.map((point) => `${point.x},${point.y}`).join(' ')} fill="rgba(0,229,255,.08)" stroke="#00e5ff" strokeWidth="0.003" />)}
                  {objects.map((object, index) => {
                    const [x, y, width, height] = object.bbox;
                    // Tracking is optional, so multiple detections in one frame can
                    // legitimately share the same track/class identity. Include the
                    // frame and per-frame position to make React discard every stale
                    // SVG node when fresh overlay metadata arrives.
                    return <g key={`${preview.overlay?.frame_num ?? 0}-${index}-${object.class_id}`}>
                      <rect x={x} y={y} width={width} height={height} fill="none" stroke="#76ff03" strokeWidth="0.003" />
                      <rect x={x} y={Math.max(0, y - 0.035)} width={Math.min(width, 0.28)} height="0.035" fill="rgba(0,0,0,.75)" />
                      <text x={x + 0.004} y={Math.max(0.025, y - 0.009)} fill="#fff" fontSize="0.022">{object.class_name} {(object.confidence * 100).toFixed(0)}% #{object.track_id}</text>
                    </g>;
                  })}
                </Box>
              )}
            </Box>
          ) : <Typography color="rgba(255,255,255,.5)">Select a camera and start monitoring</Typography>}
        </Box>
      </Stack>
    </Paper>
  );
}
