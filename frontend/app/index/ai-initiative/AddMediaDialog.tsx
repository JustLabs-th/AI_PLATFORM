'use client';

// Lets a user stage new dataset images from 3 sources — direct image files,
// frames captured from an uploaded video, or frames grabbed from a live RTSP
// stream — before they're added to a dataset. This dialog itself only builds
// a local, in-memory list of File objects and hands them back to the parent
// (DatasetsTab) via onAdd; DatasetsTab is what actually uploads each one via
// POST /v1/datasets/{id}/images/upload (see its uploadStagedItem).
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box,
  Typography,
  Button,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  CircularProgress,
} from '@mui/material';
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate';
import VideocamIcon from '@mui/icons-material/Videocam';
import SettingsInputAntennaIcon from '@mui/icons-material/SettingsInputAntenna';
import DeleteIcon from '@mui/icons-material/Delete';
import PhotoCameraIcon from '@mui/icons-material/PhotoCamera';
import PowerSettingsNewIcon from '@mui/icons-material/PowerSettingsNew';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import EdgeCameraCapture from './EdgeCameraCapture';

export interface CapturedMedia {
  file: File;
  source: 'image' | 'video' | 'rtsp';
}

interface AddMediaDialogProps {
  open: boolean;
  onClose: () => void;
  onAdd: (items: CapturedMedia[]) => void;
  projectKey: string;
  datasetId: string;
  onDatasetCaptured: () => void | Promise<void>;
}

interface PendingCapture {
  id: string;
  file: File;
  previewUrl: string;
  source: 'image' | 'video' | 'rtsp';
}

// Just a starting value to try — the RTSP mode works with any reachable
// rtsp:// URL, this one isn't hardcoded/required.
const RTSP_TEST_URL = 'rtsp://192.168.98.247:554/profile1';

// Every mode's content area reserves this much height (regardless of its own
// sub-state — file picked or not, connected or not) so switching between
// Upload Image / Upload Video / Connect RTSP never resizes the dialog.
const MODE_CONTENT_HEIGHT = 390;

const AddMediaDialog: React.FC<AddMediaDialogProps> = ({ open, onClose, onAdd, projectKey, datasetId, onDatasetCaptured }) => {
  const [mode, setMode] = useState<'image' | 'video' | 'rtsp'>('image');
  const [captures, setCaptures] = useState<PendingCapture[]>([]);
  const objectUrlsRef = useRef<string[]>([]);

  // ── Image mode ──
  const imageInputRef = useRef<HTMLInputElement>(null);

  // ── Video mode ──
  const videoInputRef = useRef<HTMLInputElement>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // ── RTSP mode ──
  const [rtspUrl, setRtspUrl] = useState('');
  const [rtspConnected, setRtspConnected] = useState(false);
  const [rtspStreamSrc, setRtspStreamSrc] = useState<string | null>(null);
  const [rtspError, setRtspError] = useState(false);
  const [rtspLoaded, setRtspLoaded] = useState(false);
  const [rtspDisconnecting, setRtspDisconnecting] = useState(false);
  // Kept showing (frozen, not live) after Disconnect instead of just going
  // blank — grabbed via the same one-shot /api/rtsp-proxy endpoint captureRtspFrame
  // below already relies on, right before the live connection is torn down.
  const [rtspFrozenFrameUrl, setRtspFrozenFrameUrl] = useState<string | null>(null);
  const rtspImgRef = useRef<HTMLImageElement>(null);

  const addCapture = (file: File, source: 'image' | 'video' | 'rtsp') => {
    const previewUrl = URL.createObjectURL(file);
    objectUrlsRef.current.push(previewUrl);
    setCaptures((prev) => [
      { id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, file, previewUrl, source },
      ...prev,
    ]);
  };

  const removeCapture = (id: string) => {
    setCaptures((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((c) => c.id !== id);
    });
  };

  const removeAllCaptures = () => {
    setCaptures((prev) => {
      prev.forEach((c) => URL.revokeObjectURL(c.previewUrl));
      return [];
    });
  };

  // ── Ready-to-add strip: arrow-controlled scroll instead of a visible drag scrollbar ──
  const capturesStripRef = useRef<HTMLDivElement>(null);
  const scrollCaptures = (direction: 'left' | 'right') => {
    capturesStripRef.current?.scrollBy({ left: direction === 'left' ? -300 : 300, behavior: 'smooth' });
  };

  // ── Image mode handlers ──
  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    files.forEach((f) => {
      if (f.type.startsWith('image/')) addCapture(f, 'image');
    });
    e.target.value = '';
  };

  // ── Video mode handlers ──
  const handleVideoPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(URL.createObjectURL(f));
  };

  const captureVideoFrame = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth) return;
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const t = video.currentTime.toFixed(2).replace('.', '_');
      addCapture(new File([blob], `frame_${t}s_${Date.now()}.jpg`, { type: 'image/jpeg' }), 'video');
    }, 'image/jpeg', 0.92);
  };

  // ── RTSP mode handlers ──
  // Uses /api/rtsp-mjpeg-stream — ONE persistent ffmpeg connection piping a
  // continuous multipart/x-mixed-replace stream, which the <img> tag renders
  // natively (browsers have supported this for MJPEG cameras for years). Far
  // smoother than polling /api/rtsp-proxy (a fresh RTSP connect-and-grab per
  // request) — that route is still fine for the occasional single-snapshot
  // thumbnail use elsewhere, just too choppy for something meant to look live.
  // Single clean frame straight from /api/rtsp-proxy (the existing one-shot
  // endpoint, already proven working against this camera) — shared by the
  // Capture Frame button and the disconnect-freeze below. Deliberately NOT
  // canvas-drawing the live <img> for either of these: some browsers treat a
  // multipart/x-mixed-replace image's canvas draws as tainted even when
  // same-origin, which silently no-ops toBlob().
  const grabRtspSnapshot = async (): Promise<Blob | null> => {
    if (!rtspUrl.trim()) return null;
    try {
      const res = await fetch(`/api/rtsp-proxy?url=${encodeURIComponent(rtspUrl)}&t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return null;
      return await res.blob();
    } catch {
      return null;
    }
  };

  const handleConnectRtsp = () => {
    if (!rtspUrl.trim()) return;
    setRtspError(false);
    setRtspLoaded(false);
    setRtspFrozenFrameUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setRtspStreamSrc(`/api/rtsp-mjpeg-stream?url=${encodeURIComponent(rtspUrl)}&t=${Date.now()}`);
    setRtspConnected(true);
  };

  // Synchronous teardown, no snapshot grab — used when the whole dialog is
  // closing (nobody will see a frozen frame anyway, so skip the extra fetch).
  const stopRtspStream = useCallback(() => {
    setRtspConnected(false);
    setRtspStreamSrc(null); // dropping the <img> src cancels the underlying stream request
    setRtspError(false);
    setRtspLoaded(false);
  }, []);

  // The actual Disconnect button — freezes on one last real frame first.
  const handleDisconnectRtsp = useCallback(async () => {
    setRtspDisconnecting(true);
    const blob = await grabRtspSnapshot();
    if (blob) {
      const url = URL.createObjectURL(blob);
      setRtspFrozenFrameUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
    }
    stopRtspStream();
    setRtspDisconnecting(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rtspUrl, stopRtspStream]);

  const [rtspCapturing, setRtspCapturing] = useState(false);
  const captureRtspFrame = async () => {
    if (rtspCapturing) return;
    setRtspCapturing(true);
    const blob = await grabRtspSnapshot();
    if (blob) addCapture(new File([blob], `rtsp_capture_${Date.now()}.jpg`, { type: 'image/jpeg' }), 'rtsp');
    setRtspCapturing(false);
  };

  // Full reset whenever the dialog is opened fresh
  useEffect(() => {
    if (!open) return;
    setMode('image');
  }, [open]);

  const handleClose = () => {
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(null);
    stopRtspStream();
    if (rtspFrozenFrameUrl) URL.revokeObjectURL(rtspFrozenFrameUrl);
    setRtspFrozenFrameUrl(null);
    objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    objectUrlsRef.current = [];
    setCaptures([]);
    onClose();
  };

  const handleConfirm = () => {
    if (captures.length > 0) {
      onAdd(captures.map((c) => ({ file: c.file, source: c.source })));
    }
    handleClose();
  };

  return (
    <Dialog
      open={open}
      onClose={(_event, reason) => {
        // Backdrop click must NOT close this dialog — there's often an
        // in-progress video/RTSP capture session staged here, so an
        // accidental outside click shouldn't discard it. Only the explicit
        // Cancel button (or a successful Add) closes it.
        if (reason === 'backdropClick') return;
        handleClose();
      }}
      maxWidth="md"
      fullWidth
      PaperProps={{ sx: { borderRadius: '12px', border: '1px solid', borderColor: 'divider', backgroundImage: 'none' } }}
    >
      <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3 }}>
        <Typography component="div" variant="h6" fontWeight={800} sx={{ fontSize: '1.15rem' }}>
          Add Media
        </Typography>
        <Typography component="div" variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
          Upload images, capture frames from a video, or grab frames from a live RTSP stream.
        </Typography>
      </DialogTitle>
      <DialogContent sx={{ px: 3, pb: 1 }}>
        <ToggleButtonGroup
          value={mode}
          exclusive
          onChange={(_, v) => { if (v) setMode(v); }}
          size="small"
          sx={{ mb: 2 }}
        >
          <ToggleButton value="image" sx={{ px: 2, textTransform: 'none', gap: 0.75 }}>
            <AddPhotoAlternateIcon fontSize="small" /> Upload Image
          </ToggleButton>
          <ToggleButton value="video" sx={{ px: 2, textTransform: 'none', gap: 0.75 }}>
            <VideocamIcon fontSize="small" /> Upload Video
          </ToggleButton>
          <ToggleButton value="rtsp" sx={{ px: 2, textTransform: 'none', gap: 0.75 }}>
            <SettingsInputAntennaIcon fontSize="small" /> Connect RTSP
          </ToggleButton>
        </ToggleButtonGroup>

        {/* ── Image mode ── */}
        {mode === 'image' && (
          <Box sx={{ height: MODE_CONTENT_HEIGHT, display: 'flex', flexDirection: 'column' }}>
            <Box
              sx={{
                flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                border: '1px dashed', borderColor: 'divider', borderRadius: '10px', cursor: 'pointer',
                '&:hover': { borderColor: '#0073EA' },
              }}
              onClick={() => imageInputRef.current?.click()}
            >
              <input ref={imageInputRef} type="file" hidden multiple accept="image/*" onChange={handleImagePick} />
              <AddPhotoAlternateIcon sx={{ fontSize: 36, color: 'text.disabled', mb: 1 }} />
              <Typography variant="body2" color="text.secondary">
                Click to choose image file(s)
              </Typography>
            </Box>
          </Box>
        )}

        {/* ── Video mode ── */}
        {mode === 'video' && (
          <Box sx={{ height: MODE_CONTENT_HEIGHT, display: 'flex', flexDirection: 'column' }}>
            {!videoUrl ? (
              <Box
                sx={{
                  flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                  border: '1px dashed', borderColor: 'divider', borderRadius: '10px', cursor: 'pointer',
                  '&:hover': { borderColor: '#0073EA' },
                }}
                onClick={() => videoInputRef.current?.click()}
              >
                <input ref={videoInputRef} type="file" hidden accept="video/*" onChange={handleVideoPick} />
                <VideocamIcon sx={{ fontSize: 36, color: 'text.disabled', mb: 1 }} />
                <Typography variant="body2" color="text.secondary">
                  Click to choose a video file
                </Typography>
              </Box>
            ) : (
              <>
                <Box sx={{ flex: 1, minHeight: 0, bgcolor: '#000', borderRadius: '10px', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <video ref={videoRef} src={videoUrl} controls style={{ maxHeight: '100%', maxWidth: '100%' }} />
                </Box>
                <canvas ref={canvasRef} style={{ display: 'none' }} />
                <Box sx={{ display: 'flex', gap: 1, mt: 1.5 }}>
                  <Button
                    variant="contained"
                    size="small"
                    startIcon={<PhotoCameraIcon sx={{ fontSize: 16 }} />}
                    onClick={captureVideoFrame}
                    sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, bgcolor: '#0073EA', '&:hover': { bgcolor: '#005bb8' } }}
                  >
                    Capture Frame
                  </Button>
                  <Button
                    variant="outlined"
                    size="small"
                    onClick={() => videoInputRef.current?.click()}
                    sx={{ borderRadius: '8px', textTransform: 'none' }}
                  >
                    Choose Different Video
                    <input ref={videoInputRef} type="file" hidden accept="video/*" onChange={handleVideoPick} />
                  </Button>
                </Box>
              </>
            )}
          </Box>
        )}

        {/* ── RTSP mode ── */}
        {mode === 'rtsp' && (
          <>
          <EdgeCameraCapture projectKey={projectKey} datasetId={datasetId} onCaptured={onDatasetCaptured} />
          {false && <Box sx={{ height: MODE_CONTENT_HEIGHT, display: 'flex', flexDirection: 'column' }}>
            <Box sx={{ display: 'flex', gap: 1, mb: 1.5 }}>
              <TextField
                size="small"
                fullWidth
                label="RTSP URL"
                placeholder={RTSP_TEST_URL}
                value={rtspUrl}
                onChange={(e) => setRtspUrl(e.target.value)}
                disabled={rtspConnected || rtspDisconnecting}
              />
              {!rtspConnected ? (
                <Button
                  variant="contained"
                  color="success"
                  size="small"
                  onClick={handleConnectRtsp}
                  disabled={!rtspUrl.trim() || rtspDisconnecting}
                  sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, whiteSpace: 'nowrap' }}
                >
                  Connect
                </Button>
              ) : (
                <Button
                  variant="outlined"
                  color="error"
                  size="small"
                  startIcon={rtspDisconnecting ? <CircularProgress size={14} color="inherit" /> : <PowerSettingsNewIcon sx={{ fontSize: 16 }} />}
                  onClick={handleDisconnectRtsp}
                  disabled={rtspDisconnecting}
                  sx={{ borderRadius: '8px', textTransform: 'none', whiteSpace: 'nowrap' }}
                >
                  Disconnect
                </Button>
              )}
            </Box>

            <Box sx={{
              flex: 1, minHeight: 0, position: 'relative',
              bgcolor: '#000', borderRadius: '10px', overflow: 'hidden',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}>
              {rtspConnected ? (
                <>
                  {rtspStreamSrc && !rtspError && (
                    <img
                      ref={rtspImgRef}
                      src={rtspStreamSrc || undefined}
                      alt="RTSP preview"
                      style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain', display: rtspLoaded ? 'block' : 'none' }}
                      onLoad={() => setRtspLoaded(true)}
                      onError={() => setRtspError(true)}
                    />
                  )}
                  {rtspError ? (
                    <Typography sx={{ color: '#f44336', fontSize: '0.8rem', px: 3, textAlign: 'center' }}>
                      Can't reach this stream — check the RTSP URL and that the camera is reachable from the server.
                    </Typography>
                  ) : !rtspLoaded ? (
                    <CircularProgress size={28} sx={{ color: '#fff' }} />
                  ) : null}
                </>
              ) : rtspFrozenFrameUrl ? (
                <>
                  <img
                    src={rtspFrozenFrameUrl || undefined}
                    alt="RTSP disconnected — last frame"
                    style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain', opacity: 0.5 }}
                  />
                  <Box sx={{
                    position: 'absolute', top: 10, left: 10,
                    bgcolor: 'rgba(0,0,0,0.6)', color: '#fff',
                    fontSize: '0.68rem', fontWeight: 700, px: 1, py: 0.4, borderRadius: '4px',
                    textTransform: 'uppercase', letterSpacing: 0.3,
                  }}>
                    Disconnected
                  </Box>
                </>
              ) : (
                <Box sx={{ textAlign: 'center' }}>
                  <SettingsInputAntennaIcon sx={{ fontSize: 36, color: 'rgba(255,255,255,0.3)', mb: 1 }} />
                  <Typography sx={{ color: 'rgba(255,255,255,0.5)', fontSize: '0.8rem' }}>
                    Not connected
                  </Typography>
                </Box>
              )}
            </Box>

            <Box sx={{ mt: 1.5 }}>
              <Button
                variant="contained"
                size="small"
                startIcon={rtspCapturing ? <CircularProgress size={16} color="inherit" /> : <PhotoCameraIcon sx={{ fontSize: 16 }} />}
                onClick={captureRtspFrame}
                disabled={!rtspConnected || !rtspLoaded || rtspCapturing}
                sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, bgcolor: '#0073EA', '&:hover': { bgcolor: '#005bb8' } }}
              >
                {rtspCapturing ? 'Capturing…' : 'Capture Frame'}
              </Button>
            </Box>
          </Box>}
          </>
        )}

        {/* ── Captured list ── */}
        {captures.length > 0 && (
          <Box sx={{ mt: 3 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Ready to add ({captures.length})
              </Typography>
              <Button
                onClick={removeAllCaptures}
                color="error"
                size="small"
                startIcon={<DeleteSweepIcon sx={{ fontSize: 16 }} />}
                sx={{ textTransform: 'none', fontWeight: 600, fontSize: '0.75rem' }}
              >
                Delete all
              </Button>
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 1 }}>
              <IconButton size="small" onClick={() => scrollCaptures('left')} sx={{ border: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
                <ChevronLeftIcon fontSize="small" />
              </IconButton>
              <Box
                ref={capturesStripRef}
                sx={{
                  display: 'flex', flexWrap: 'nowrap', overflowX: 'auto', gap: 1,
                  scrollBehavior: 'smooth',
                  scrollbarWidth: 'none', // Firefox
                  '&::-webkit-scrollbar': { display: 'none' }, // Chrome/Edge/Safari
                }}
              >
                {captures.map((c) => (
                  <Box
                    key={c.id}
                    sx={{
                      position: 'relative', width: 88, height: 88, flexShrink: 0,
                      borderRadius: '8px', overflow: 'hidden', border: '1px solid', borderColor: 'divider',
                    }}
                  >
                    <Box component="img" src={c.previewUrl} alt={c.file.name} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    <IconButton
                      size="small"
                      onClick={() => removeCapture(c.id)}
                      sx={{
                        position: 'absolute', top: 2, right: 2,
                        bgcolor: 'rgba(0,0,0,0.55)', color: '#fff', p: 0.25,
                        '&:hover': { bgcolor: 'rgba(211,47,47,0.85)' },
                      }}
                    >
                      <DeleteIcon sx={{ fontSize: 14 }} />
                    </IconButton>
                  </Box>
                ))}
              </Box>
              <IconButton size="small" onClick={() => scrollCaptures('right')} sx={{ border: '1px solid', borderColor: 'divider', flexShrink: 0 }}>
                <ChevronRightIcon fontSize="small" />
              </IconButton>
            </Box>
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5, pt: 2, gap: 0 }}>
        <Button onClick={handleClose} color="error" size="small" sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 600 }}>
          Cancel
        </Button>
        <Button
          onClick={handleConfirm}
          variant="contained"
          disableElevation
          size="small"
          disabled={captures.length === 0}
          sx={{ minWidth: 100, borderRadius: '8px', textTransform: 'none', fontWeight: 700, bgcolor: '#0073EA', '&:hover': { bgcolor: '#005bb8' } }}
        >
          Add {captures.length > 0 ? captures.length : ''}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default AddMediaDialog;
