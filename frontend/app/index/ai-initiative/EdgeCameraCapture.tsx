'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, MenuItem, TextField, Typography } from '@mui/material';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import StopIcon from '@mui/icons-material/Stop';
import { workflowApi, type EdgeCamera, type WorkflowEdge } from '@/lib/workflowApi';
import { aiFetch } from '@/lib/aiAuth';
import { useCameraLivePreview } from '@/app/hooks/useCameraLivePreview';

export default function EdgeCameraCapture({
  projectKey,
  datasetId,
  onCaptured,
}: {
  projectKey: string;
  datasetId: string;
  onCaptured: () => void | Promise<void>;
}) {
  const [edges, setEdges] = useState<WorkflowEdge[]>([]);
  const [cameras, setCameras] = useState<Array<EdgeCamera & { edgeName: string }>>([]);
  const [cameraId, setCameraId] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [loadError, setLoadError] = useState('');
  const cancelled = useRef(false);
	const videoRef = useRef<HTMLVideoElement | null>(null);

  const { previewState, previewError, mediaStream, startLive: startLiveFor, stopLive } = useCameraLivePreview(projectKey);

  useEffect(() => {
    if (videoRef.current) videoRef.current.srcObject = mediaStream;
  }, [mediaStream]);

  useEffect(() => {
    cancelled.current = false;
    setLoadError('');
    void workflowApi.listEdges(projectKey)
      .then(async (rows) => {
        const details = await Promise.all(rows.map((edge) => workflowApi.getEdge(projectKey, edge.edge_key)));
        if (cancelled.current) return;
        setEdges(details);
        const next = Array.from(new Map(details.flatMap((edge) =>
          (edge.cameras || []).filter((camera) => camera.enabled)
            .map((camera) => ({ ...camera, edgeName: edge.name })))
          .map((camera) => [`${camera.edge_id}:${camera.camera_key}`, camera])).values());
        setCameras(next);
        // Camera rows can be replaced when the backend cleans up duplicate
        // heartbeat records. Do not retain a now-deleted UUID just because
        // this dialog/component is still mounted.
        setCameraId((current) =>
          current && next.some((camera) => camera.id === current)
            ? current
            : next[0]?.id || '',
        );
      })
      .catch((cause) => setLoadError(cause instanceof Error ? cause.message : 'Failed to load Edge cameras.'));
    return () => { cancelled.current = true; };
  }, [projectKey]);

  // Reset any live session whenever the camera selection changes, and on
  // unmount (component cleanup, dialog close, navigation away).
  useEffect(() => () => { void stopLive('idle'); }, [cameraId, stopLive]);

  const startLive = () => void startLiveFor(cameraId);

  const captureToDataset = async () => {
    const video = videoRef.current;
    if (!cameraId || capturing || !mediaStream || !video || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      setCaptureError('Start Live and wait for the camera image before capturing.');
      return;
    }
    setCapturing(true);
    setCaptureError('');
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      if (!canvas.width || !canvas.height) throw new Error('The live frame has no usable dimensions yet.');
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Could not create the capture canvas.');
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((value) => value ? resolve(value) : reject(new Error('Could not encode the captured frame.')), 'image/jpeg', 0.92);
      });
      const formData = new FormData();
      formData.append('image', new File([blob], `${selectedCamera?.camera_key || 'camera'}_${Date.now()}.jpg`, { type: 'image/jpeg' }));
      const response = await aiFetch(`/projects/${projectKey}/datasets/${datasetId}/images/upload`, {
        method: 'POST',
        body: formData,
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(body?.detail || body?.title || 'Failed to upload the captured frame.');
      await onCaptured();
    } catch (cause) {
      setCaptureError(cause instanceof Error ? cause.message : 'Camera capture failed.');
    } finally {
      if (!cancelled.current) setCapturing(false);
    }
  };

  const selectedCamera = cameras.find((camera) => camera.id === cameraId);
  const cameraOffline = selectedCamera?.status === 'no_signal';
  const isLiveBusy = previewState === 'connecting' || previewState === 'live' || previewState === 'reconnecting';

  return (
    <Box sx={{ height: 390, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <TextField select size="small" label="Edge Camera" value={cameraId}
        onChange={(event) => setCameraId(event.target.value)} disabled={capturing || isLiveBusy}>
        {cameras.map((camera) => (
          <MenuItem key={camera.id} value={camera.id}>
            {camera.edgeName} / {camera.camera_key}{camera.status ? ` (${camera.status})` : ''}
          </MenuItem>
        ))}
      </TextField>
      {edges.length > 0 && cameras.length === 0 && <Alert severity="warning">No enabled cameras are reported by this Project&apos;s Edges.</Alert>}
      {loadError && <Alert severity="error">{loadError}</Alert>}
      {captureError && <Alert severity="error">{captureError}</Alert>}
      {previewState === 'error' && previewError && <Alert severity="warning">{previewError}</Alert>}

      <Box sx={{ flex: 1, minHeight: 0, bgcolor: '#000', borderRadius: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', position: 'relative' }}>
        {previewState === 'connecting' && !mediaStream && <CircularProgress sx={{ color: '#fff' }} />}
        {mediaStream && (
          <Box component="video" ref={videoRef} autoPlay playsInline muted
            sx={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        )}
        {!mediaStream && previewState !== 'connecting' && (
          <Typography color="rgba(255,255,255,.55)">
            {previewState === 'stopped' ? 'Live preview stopped' :
              previewState === 'error' ? 'Live preview unavailable' :
                'Select a camera and press Start Live'}
          </Typography>
        )}
        {previewState === 'reconnecting' && (
          <Box sx={{ position: 'absolute', top: 8, right: 8, display: 'flex', alignItems: 'center', gap: 0.5, bgcolor: 'rgba(0,0,0,.6)', px: 1, py: 0.5, borderRadius: 1 }}>
            <CircularProgress size={12} sx={{ color: '#fff' }} />
            <Typography variant="caption" color="#fff">Reconnecting…</Typography>
          </Box>
        )}
      </Box>

      <Box sx={{ display: 'flex', gap: 1 }}>
        {isLiveBusy ? (
          <Button variant="outlined" color="error" startIcon={<StopIcon />} onClick={() => void stopLive('stopped')}>
            Stop
          </Button>
        ) : (
          <Button variant="outlined" startIcon={<PlayArrowIcon />} disabled={!cameraId || cameraOffline}
            onClick={() => void startLive()}>
            Start Live
          </Button>
        )}
        <Button variant="contained" startIcon={capturing ? <CircularProgress size={16} color="inherit" /> : <PhotoCameraIcon />}
          disabled={!cameraId || !mediaStream || capturing} onClick={() => void captureToDataset()}>
          {capturing ? 'Capturing…' : 'Capture to Dataset'}
        </Button>
      </Box>
    </Box>
  );
}
