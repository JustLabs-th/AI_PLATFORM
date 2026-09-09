'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useAlertDialog } from '@/components/AlertDialog';
import { aiFetch, getStoredUser } from '@/lib/aiAuth';
import {
  Box,
  Typography,
  Chip,
  Grid,
  Card,
  CardContent,
  Button,
  TextField,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Pagination,
  MenuItem,
} from '@mui/material';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import ModelTrainingIcon from '@mui/icons-material/ModelTraining';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import UploadFileIcon from '@mui/icons-material/UploadFile';

interface ModelVersion {
  id: string;
  project_id: string;
  version_num: number;
  is_pretrained: boolean;
  job_id?: string;
  name?: string;
  metrics?: unknown;
  onnx_key?: string;
  storage_bucket?: string;
  storage_key?: string;
  task_type?: 'detect' | 'pose';
  output_metadata?: Record<string, unknown>;
  created_at: string;
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return iso;
  }
}

// Best-effort — metrics is documented as a base64-encoded string; if it
// doesn't decode/parse cleanly we just show nothing extra rather than error.
function decodeMetrics(raw?: unknown): Record<string, unknown> | null {
  if (!raw) return null;
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw !== 'string') return null;
  for (const candidate of [raw, (() => {
    try { return atob(raw); } catch { return ''; }
  })()]) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {}
  }
  return null;
}

function formatMetricValue(v: unknown): string {
  if (typeof v === 'number') return v <= 1 ? `${(v * 100).toFixed(1)}%` : v.toFixed(2);
  return String(v);
}

interface ModelVersionsTabProps {
  projectKey: string;
  visible?: boolean;
  // Lets the empty state jump straight to the Model Training tab — that tab
  // lives on the parent page (ai-initiative/[key]/page.tsx), not here, so
  // navigating there is just switching that page's own activeTab state.
  onGoToTraining?: () => void;
}

const ModelVersionsTab: React.FC<ModelVersionsTabProps> = ({ projectKey, visible, onGoToTraining }) => {
  const { showAlert, dialog: alertDialogEl } = useAlertDialog();

  const [versions, setVersions] = useState<ModelVersion[]>([]);
  const [loading, setLoading] = useState(true);
  // Import (.pt) is superadmin-only — bringing an unvetted weights file
  // straight into a project's model registry (no training job, no metrics
  // to review) is a much higher-trust action than anything else on this tab.
  const isSuperadmin = getStoredUser()?.is_system_admin === true;

  // GET /v1/projects/{key}/models has no limit/offset — it always returns
  // every version for the project in one shot, so pagination here is purely
  // client-side (slice the already-fetched array), same approach as the
  // Training Jobs table's JOBS_PER_PAGE.
  const VERSIONS_PER_PAGE = 24;
  const [page, setPage] = useState(1);
  const pageCount = Math.max(1, Math.ceil(versions.length / VERSIONS_PER_PAGE));
  const paginatedVersions = versions.slice((page - 1) * VERSIONS_PER_PAGE, page * VERSIONS_PER_PAGE);

  const fetchVersions = async () => {
    try {
      setLoading(true);
      const res = await aiFetch(`/projects/${projectKey}/models`);
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to load model versions');
      const list: ModelVersion[] = Array.isArray(body?.data) ? body.data : [];
      const hydrated = await Promise.all(
        list.map(async (version) => {
          if (decodeMetrics(version.metrics) || !version.job_id) return version;
          try {
            const metricsRes = await aiFetch(`/jobs/${version.job_id}/metrics`);
            const metricsBody = await metricsRes.json();
            if (!metricsRes.ok || !Array.isArray(metricsBody?.data)) return version;
            const history = metricsBody.data as { epoch?: number; metrics?: unknown }[];
            const latest = [...history]
              .filter((entry) => decodeMetrics(entry.metrics))
              .sort((a, b) => Number(b.epoch || 0) - Number(a.epoch || 0))[0];
            return latest ? { ...version, metrics: latest.metrics } : version;
          } catch {
            return version;
          }
        })
      );
      setVersions(hydrated);
    } catch (error: any) {
      console.error('Fetch model versions error:', error);
      await showAlert(error?.message || 'Failed to load model versions.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (visible === false) return;
    setPage(1);
    fetchVersions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey, visible]);

  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importName, setImportName] = useState('');
  const [importTaskType, setImportTaskType] = useState<'detect' | 'pose'>('detect');
  const [importClassNames, setImportClassNames] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleOpenImport = () => {
    setImportFile(null);
    setImportName('');
    setImportTaskType('detect');
    setImportClassNames('');
    setImportOpen(true);
  };

  const handleImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pt')) {
      showAlert('Please select a .pt model file.');
      return;
    }
    setImportFile(file);
    if (!importName) setImportName(file.name.replace(/\.pt$/i, ''));
  };

  const handleImport = async () => {
    if (!importFile) return;
    setImporting(true);
    try {
      const formData = new FormData();
      formData.append('model', importFile);
      if (importName.trim()) formData.append('name', importName.trim());
      formData.append('task_type', importTaskType);
      const classNames = importClassNames.split(',').map((value) => value.trim()).filter(Boolean);
      formData.append(
        'output_metadata',
        JSON.stringify(importTaskType === 'pose'
          ? { keypoint_count: 17, keypoint_format: 'coco17', class_names: classNames.length ? classNames : ['person'] }
          : { class_names: classNames })
      );
      const res = await aiFetch(`/projects/${projectKey}/models/import`, {
        method: 'POST',
        body: formData,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Import failed');
      setImportOpen(false);
      await fetchVersions();
    } catch (error: any) {
      console.error('Import model error:', error);
      await showAlert(error?.message || 'Failed to import model.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Box>
      {/*       <Box sx={{ mb: 3 }}>
              <Typography variant="h5" sx={{ fontWeight: 700 }}>
                Model Versions
              </Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.5 }}>
                Every trained and pretrained model version produced for this project
              </Typography>
            </Box> */}
      {isSuperadmin && versions.length > 0 && (
        <Box display="flex" justifyContent="flex-end" mb={2}>
          <Button
            variant="contained"
            size="small"
            startIcon={<UploadFileIcon sx={{ fontSize: '1rem' }} />}
            onClick={handleOpenImport}
            sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 600, fontSize: '0.8rem', boxShadow: 'none', bgcolor: '#0073EA', '&:hover': { bgcolor: '#005bb8', boxShadow: 'none' } }}
          >
            Import Model (.pt)
          </Button>
        </Box>
      )}
      {loading ? (
        <CenteredSpinner size={28} />
      ) : versions.length === 0 ? (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '60vh', // ปรับความสูงตาม container ที่ต้องการให้อยู่กลาง
            textAlign: 'center',
          }}
        >
          {/* กล่องใส่ไอคอนสไตล์ตามภาพ */}
          <Box
            sx={{
              width: 72,
              height: 72,
              borderRadius: 4, // ขอบโค้งมนแบบในรูป
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '1px solid',
              borderColor: 'divider',
              mb: 2,
            }}
          >
            <FolderOpenIcon sx={{ fontSize: 32, color: 'text.secondary' }} />
          </Box>

          {/*ข้อความ */}
          <Typography color="text.secondary" sx={{ fontSize: '0.85rem', mb: (onGoToTraining || isSuperadmin) ? 2 : 0 }}>
            No trained model versions for this project yet.
          </Typography>

          <Box display="flex" gap={1.5}>
            {onGoToTraining && (
              <Button
                variant="contained"
                disableElevation
                size="small"
                endIcon={<ArrowForwardIcon sx={{ fontSize: 16 }} />}
                onClick={onGoToTraining}
                sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, bgcolor: '#0073EA', '&:hover': { bgcolor: '#005bb8' } }}
              >
                Go to Model Training
              </Button>
            )}
            {isSuperadmin && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<UploadFileIcon sx={{ fontSize: '1rem' }} />}
                onClick={handleOpenImport}
                sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }}
              >
                Import Model (.pt)
              </Button>
            )}
          </Box>
    </Box>

        
      ) : (
        <Grid container spacing={2}>
          {paginatedVersions.map((v) => {
            const metrics = decodeMetrics(v.metrics);
            return (
              <Grid
                key={v.id}
                size={{
                  xs: 12,
                  sm: 6,
                  md: 4,
                  lg: 3
                }}>
                <Card
                  elevation={0}
                  sx={{
                    borderRadius: 2.5,
                    border: '1px solid',
                    borderColor: 'divider',
                    backgroundColor: 'background.paper',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                    transition: 'all 0.2s ease-in-out',
                    '&:hover': {
                      borderColor: 'primary.main',
                      boxShadow: (theme) =>
                        theme.palette.mode === 'dark'
                          ? '0 8px 24px -4px rgba(0,0,0,0.5)'
                          : '0 8px 24px -4px rgba(0,0,0,0.08)',
                      transform: 'translateY(-2px)',
                    },
                  }}
                >
                  <CardContent sx={{ p: 2.25, flex: 1, display: 'flex', flexDirection: 'column' }}>
                    {/* Header Section */}
                    <Box display="flex" alignItems="center" justifyContent="space-between" gap={1} mb={1.5}>
                      <Box display="flex" alignItems="center" gap={1.25} minWidth={0}>
                        <Box
                          sx={{
                            p: 0.85,
                            borderRadius: 1.5,
                            bgcolor: (theme) =>
                              theme.palette.mode === 'dark' ? 'action.hover' : 'primary.50',
                            color: 'primary.main',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <ModelTrainingIcon sx={{ fontSize: '1.15rem' }} />
                        </Box>
                        <Typography
                          variant="subtitle1"
                          sx={{ fontSize: '0.9rem', fontWeight: 600, color: 'text.primary' }}
                          noWrap
                        >
                          {v.name || `v${v.version_num}`}
                        </Typography>
                      </Box>

                      <Chip
                        label={v.is_pretrained ? 'Pretrained' : 'Trained'}
                        size="small"
                        variant={v.is_pretrained ? 'outlined' : 'filled'}
                        color={v.is_pretrained ? 'default' : 'success'}
                        sx={{
                          height: 22,
                          fontSize: '0.65rem',
                          fontWeight: 700,
                          flexShrink: 0,
                          borderRadius: 1.5,
                        }}
                      />
                    </Box>

                    {/* Meta Date */}
                    <Typography sx={{ fontSize: '0.75rem', color: 'text.secondary', mb: 2 }}>
                      Version {v.version_num} · {formatDate(v.created_at)}
                    </Typography>

                    {/* Metrics Section - ปรับเป็นก้อน Data Badges สไตล์ Dashboard */}
                    <Box sx={{ mt: 'auto' }}>
                      {metrics && Object.keys(metrics).length > 0 ? (
                        <Box
                          sx={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(3, 1fr)',
                            gap: 1,
                            p: 1.25,
                            borderRadius: 1.75,
                            bgcolor: (theme) =>
                              theme.palette.mode === 'dark'
                                ? 'rgba(255, 255, 255, 0.03)'
                                : 'action.hover',
                            border: '1px solid',
                            borderColor: 'divider',
                          }}
                        >
                          {Object.entries(metrics)
                            .slice(0, 3)
                            .map(([k, val]) => (
                              <Box key={k} sx={{ textAlign: 'center', minWidth: 0 }}>
                                <Typography
                                  sx={{
                                    fontSize: '0.65rem',
                                    color: 'text.secondary',
                                    fontWeight: 600,
                                    textTransform: 'uppercase',
                                    letterSpacing: '0.5px',
                                  }}
                                  noWrap
                                >
                                  {k}
                                </Typography>
                                <Typography
                                  sx={{
                                    fontSize: '0.8rem',
                                    fontWeight: 700,
                                    color: 'text.primary',
                                    mt: 0.25,
                                  }}
                                  noWrap
                                >
                                  {formatMetricValue(val)}
                                </Typography>
                              </Box>
                            ))}
                        </Box>
                      ) : (
                        <Box
                          sx={{
                            py: 1,
                            px: 1.5,
                            borderRadius: 1.5,
                            bgcolor: 'action.hover',
                            textAlign: 'center',
                          }}
                        >
                          <Typography sx={{ fontSize: '0.72rem', color: 'text.disabled' }}>
                            No metrics reported
                          </Typography>
                        </Box>
                      )}
                    </Box>
                  </CardContent>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}
      {!loading && versions.length > VERSIONS_PER_PAGE && (
        <Box display="flex" justifyContent="center" mt={3}>
          <Pagination
            count={pageCount}
            page={page}
            onChange={(_e, value) => setPage(value)}
            color="primary"
            shape="rounded"
          />
        </Box>
      )}
      <Dialog
        open={importOpen}
        onClose={() => !importing && setImportOpen(false)}
        maxWidth="sm"
        fullWidth
        PaperProps={{ sx: { borderRadius: '12px', border: '1px solid', borderColor: 'divider', backgroundImage: 'none' } }}
      >
        <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3 }}>
          <Typography component="div" variant="h6" fontWeight={800} sx={{ fontSize: '1.15rem' }}>
            Import Model
          </Typography>
          <Typography component="div" variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            Bring a .pt weights file directly into this project's model registry, skipping training.
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ px: 3, '& .MuiOutlinedInput-root': { borderRadius: '8px' } }}>
          <Box display="flex" flexDirection="column" gap={2.5} sx={{ mt: 0.5 }}>
            <input
              type="file"
              accept=".pt"
              ref={fileInputRef}
              style={{ display: 'none' }}
              onChange={handleImportFileChange}
            />
            <Button
              variant="outlined"
              startIcon={<UploadFileIcon sx={{ fontSize: '1.1rem' }} />}
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 600, justifyContent: 'flex-start', py: 1.25 }}
            >
              {importFile ? importFile.name : 'Select .pt file'}
            </Button>
            <TextField
              label="Name (optional)"
              size="small"
              fullWidth
              value={importName}
              onChange={(e) => setImportName(e.target.value)}
              disabled={importing}
            />
            <TextField
              select
              label="Model task"
              size="small"
              fullWidth
              value={importTaskType}
              onChange={(event) => setImportTaskType(event.target.value as 'detect' | 'pose')}
              disabled={importing}
              helperText={importTaskType === 'pose'
                ? 'Ultralytics COCO pose model with 17 keypoints.'
                : 'Object detection model that produces bounding boxes.'}
            >
              <MenuItem value="detect">Object detection</MenuItem>
              <MenuItem value="pose">Pose estimation (COCO 17)</MenuItem>
            </TextField>
            {importTaskType === 'detect' && (
              <TextField
                label="Class names (in model index order)"
                size="small"
                fullWidth
                required
                value={importClassNames}
                onChange={(event) => setImportClassNames(event.target.value)}
                disabled={importing}
                placeholder="0, 1, 2, A, B, C"
                helperText="Required for DeepStream. Enter every class exactly in the order stored in the model."
              />
            )}
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, pt: 2, gap: 0 }}>
          <Button onClick={() => setImportOpen(false)} color="error" size="small" disabled={importing} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 600 }}>
            Cancel
          </Button>
          <Button
            onClick={handleImport}
            variant="contained"
            disableElevation
            size="small"
            disabled={!importFile || importing || (importTaskType === 'detect' && !importClassNames.trim())}
            sx={{ minWidth: 100, borderRadius: '8px', textTransform: 'none', fontWeight: 700, bgcolor: '#0073EA', '&:hover': { bgcolor: '#005bb8' } }}
          >
            {importing ? <CenteredSpinner size={18} /> : 'Import'}
          </Button>
        </DialogActions>
      </Dialog>
      {alertDialogEl}
    </Box>
  );
};

export default ModelVersionsTab;
