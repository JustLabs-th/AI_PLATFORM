'use client';

// Bulk-imports images (optionally a full YOLO-format dataset with labels)
// into a dataset via POST /v1/datasets/{id}/images/import — a zip containing
// data.yaml is auto-detected server-side as YOLO format (images + labels +
// annotations all imported); without one, only the image files are pulled
// in. This is the "Upload ZIP" flow that used to live on the Model Training
// tab — training only ever runs against a dataset already in the project
// now, so bulk-uploading belongs here instead.
import React, { useEffect, useRef, useState } from 'react';
import {
  Box,
  Typography,
  Button,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  Alert,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Divider,
  List,
  ListItem,
  ListItemIcon,
  ListItemText,
  Paper,
  LinearProgress,
  TextField,
  ToggleButtonGroup,
  ToggleButton,
  useTheme,
  Autocomplete,
  Avatar,
  Stack,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import FolderIcon from '@mui/icons-material/Folder';
import InsertDriveFileIcon from '@mui/icons-material/InsertDriveFile';
import ImageIcon from '@mui/icons-material/Image';
import ArchiveIcon from '@mui/icons-material/Archive';
import { aiFetch } from '@/lib/aiAuth';
import { formatDatasetBytes } from './useDatasetOptions';

const FOLDER_ICON_COLOR = '#FFC107';

interface ImportResult {
  imported: number;
  skipped: number;
  annotations_created: number;
}

interface DatasetOption {
  id: string;
  name: string;
  description?: string;
  image_count?: number;
  size_bytes?: number;
}

interface ImportZipDialogProps {
  open: boolean;
  onClose: () => void;
  projectKey: string;
  // Available datasets to import into — lets the user pick an existing one
  // or type a name for a brand new one, since this dialog is launched from
  // the dataset LIST page (no dataset already open/selected).
  datasets: DatasetOption[];
  onImported: () => void;
}

const ImportZipDialog: React.FC<ImportZipDialogProps> = ({ open, onClose, projectKey, datasets, onImported }) => {
  const theme = useTheme();
  const [file, setFile] = useState<File | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Target dataset — an existing one from this project, or a brand new one
  // created on the fly right before the import call.
  const [targetMode, setTargetMode] = useState<'existing' | 'new'>(datasets.length > 0 ? 'existing' : 'new');
  const [selectedDatasetId, setSelectedDatasetId] = useState('');
  const [newDatasetName, setNewDatasetName] = useState('');
  const [newDatasetDescription, setNewDatasetDescription] = useState('');

  useEffect(() => {
    if (!open) return;
    setTargetMode(datasets.length > 0 ? 'existing' : 'new');
    setSelectedDatasetId('');
    setNewDatasetName('');
    setNewDatasetDescription('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const reset = () => {
    setFile(null);
    setImporting(false);
    setResult(null);
    setError(null);
  };

  const handleClose = () => {
    if (importing) return;
    reset();
    onClose();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    if (!f.name.toLowerCase().endsWith('.zip')) {
      setError('Please select a .zip file');
      return;
    }
    setError(null);
    setResult(null);
    setFile(f);
  };

  const handleImport = async () => {
    if (!file) return;
    if (targetMode === 'existing' && !selectedDatasetId) {
      setError('Please select a dataset');
      return;
    }
    if (targetMode === 'new' && !newDatasetName.trim()) {
      setError('Please enter a name for the new dataset');
      return;
    }
    setImporting(true);
    setError(null);
    try {
      let datasetId = selectedDatasetId;
      if (targetMode === 'new') {
        const createRes = await aiFetch(`/projects/${projectKey}/datasets`, {
          method: 'POST',
          body: { name: newDatasetName.trim(), description: newDatasetDescription.trim() },
        });
        const createBody = await createRes.json();
        if (!createRes.ok) throw new Error(createBody?.detail || createBody?.title || 'Failed to create dataset');
        datasetId = createBody.data.id;
      }

      const formData = new FormData();
      formData.append('file', file);
      const res = await aiFetch(`/projects/${projectKey}/datasets/${datasetId}/images/import`, {
        method: 'POST',
        body: formData,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Import failed');
      setResult(body as ImportResult);
      onImported();
    } catch (err: any) {
      setError(err?.message || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  return (
    <Dialog
      open={open}
      // Only the X button (or Import Another/Done) closes this — a
      // backdrop click or Escape mid-import would otherwise abandon an
      // in-flight upload with no way to tell if it actually finished.
      onClose={(_event, reason) => {
        if (reason === 'backdropClick' || reason === 'escapeKeyDown') return;
        handleClose();
      }}
      maxWidth="lg"
      fullWidth
      PaperProps={{ sx: { borderRadius: '12px', border: '1px solid', borderColor: 'divider', backgroundImage: 'none' } }}
    >
      <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
        <Box>
          <Typography component="div" variant="h6" fontWeight={800} sx={{ fontSize: '1.15rem' }}>
            Import ZIP into Dataset
          </Typography>
          <Typography component="div" variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            Bulk-upload images (optionally a full YOLO dataset with labels) directly into this dataset.
          </Typography>
        </Box>
        <IconButton size="small" onClick={handleClose} disabled={importing}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>
      <DialogContent sx={{ px: 3, pb: 3 }}>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: { xs: '1fr', md: '1fr 420px' },
            gap: 2,
            mt: 1,
          }}
        >
          {/* Left — target dataset + upload zone */}
          <Box>
            <Paper elevation={0} sx={{ p: 2.5, mb: 2, border: `1px solid ${theme.palette.divider}`, borderRadius: 2 }}>
              <Typography variant="subtitle2" fontWeight={700} mb={1.5}>Import into</Typography>
              <ToggleButtonGroup
                value={targetMode}
                exclusive
                onChange={(_, v) => v && !importing && setTargetMode(v)}
                size="small"
                sx={{ mb: 2 }}
              >
                <ToggleButton value="existing" disabled={importing || datasets.length === 0} sx={{ textTransform: 'none', fontWeight: 600, px: 2 }}>
                  Existing Dataset
                </ToggleButton>
                <ToggleButton value="new" disabled={importing} sx={{ textTransform: 'none', fontWeight: 600, px: 2 }}>
                  New Dataset
                </ToggleButton>
              </ToggleButtonGroup>

              {targetMode === 'existing' ? (
                <Autocomplete
                  fullWidth
                  size="small"
                  disabled={importing}
                  options={datasets}
                  getOptionLabel={(d) => d.name}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  value={datasets.find((d) => d.id === selectedDatasetId) || null}
                  onChange={(_e, value) => setSelectedDatasetId(value ? value.id : '')}
                  noOptionsText="No datasets in this project yet"
                  renderOption={(props, d) => (
                    <li {...props} key={d.id}>
                      <Stack direction="row" spacing={1.5} alignItems="center" width="100%">
                        <Avatar sx={{ width: 32, height: 32, bgcolor: 'action.selected' }}>
                          <FolderIcon fontSize="small" sx={{ color: FOLDER_ICON_COLOR }} />
                        </Avatar>
                        <Box flex={1} minWidth={0}>
                          <Typography variant="body2" noWrap>{d.name}</Typography>
                          <Typography variant="caption" color="text.secondary" noWrap component="div">
                            {d.image_count ?? 0} {d.image_count === 1 ? 'image' : 'images'}
                            {d.size_bytes !== undefined ? ` · ${formatDatasetBytes(d.size_bytes)}` : ''}
                            {d.description ? ` · ${d.description}` : ''}
                          </Typography>
                        </Box>
                      </Stack>
                    </li>
                  )}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      label="Dataset"
                      helperText={
                        selectedDatasetId
                          ? datasets.find((d) => d.id === selectedDatasetId)?.description || 'No description.'
                          : ' '
                      }
                    />
                  )}
                />
              ) : (
                <Box display="flex" flexDirection="column" gap={2}>
                  <TextField
                    label="New dataset name"
                    size="small"
                    fullWidth
                    required
                    disabled={importing}
                    value={newDatasetName}
                    onChange={(e) => setNewDatasetName(e.target.value)}
                    autoFocus
                  />
                  <TextField
                    label="Description"
                    size="small"
                    fullWidth
                    multiline
                    minRows={2}
                    disabled={importing}
                    value={newDatasetDescription}
                    onChange={(e) => setNewDatasetDescription(e.target.value)}
                  />
                </Box>
              )}
            </Paper>

            <Paper
              elevation={0}
              sx={{
                p: 4,
                border: `2px dashed ${theme.palette.divider}`,
                borderRadius: 2,
                textAlign: 'center',
                bgcolor: theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.02)' : 'rgba(0,0,0,0.015)',
              }}
            >
              <ArchiveIcon sx={{ fontSize: 56, color: 'primary.main', mb: 1.5 }} />
              <Typography variant="h6" fontWeight={600} mb={0.5}>
                Upload a .zip file
              </Typography>
              <Typography color="text.secondary" variant="body2" mb={3}>
                Plain images, or a full YOLO-format dataset (see requirements) — up to 2 GB
              </Typography>

              <input type="file" accept=".zip" ref={fileInputRef} style={{ display: 'none' }} onChange={handleFileChange} />

              {!file ? (
                <Button
                  variant="contained"
                  size="large"
                  startIcon={<ArchiveIcon />}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={importing}
                  sx={{ px: 5, py: 1.25, borderRadius: 2, textTransform: 'none', fontWeight: 600 }}
                >
                  Select ZIP File
                </Button>
              ) : (
                <Paper
                  variant="outlined"
                  sx={{
                    px: 2,
                    py: 1.5,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 2,
                    bgcolor: theme.palette.mode === 'dark' ? 'rgba(76,175,80,0.1)' : 'rgba(76,175,80,0.05)',
                    borderColor: 'success.main',
                  }}
                >
                  <ArchiveIcon sx={{ color: 'success.main' }} />
                  <Box textAlign="left">
                    <Typography variant="body2" fontWeight={600}>{file.name}</Typography>
                    <Typography variant="caption" color="text.secondary">{(file.size / (1024 * 1024)).toFixed(2)} MB</Typography>
                  </Box>
                  <IconButton size="small" onClick={() => setFile(null)} disabled={importing}>
                    <CloseIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                </Paper>
              )}
            </Paper>

            {importing && (
              <Box sx={{ mt: 2 }}>
                <LinearProgress />
                <Typography variant="caption" color="text.secondary" sx={{ mt: 1, display: 'block', textAlign: 'center' }}>
                  Uploading and importing — this can take a while for large zips...
                </Typography>
              </Box>
            )}

            {error && (
              <Alert severity="error" sx={{ mt: 2, borderRadius: 1 }}>
                {error}
              </Alert>
            )}

            {result && (
              <Alert severity="success" sx={{ mt: 2, borderRadius: 1 }}>
                Imported {result.imported} image(s)
                {result.skipped > 0 && `, skipped ${result.skipped}`}
                {result.annotations_created > 0 && `, created ${result.annotations_created} annotation(s)`}.
              </Alert>
            )}

            <Box display="flex" justifyContent="flex-end" gap={1} mt={2}>
              {!result ? (
                <Button
                  variant="contained"
                  color="success"
                  disabled={!file || importing}
                  onClick={handleImport}
                  sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }}
                >
                  {importing ? 'Importing…' : 'Import'}
                </Button>
              ) : (
                <>
                  <Button
                    variant="outlined"
                    onClick={reset}
                    sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }}
                  >
                    Import Another
                  </Button>
                  <Button
                    variant="contained"
                    onClick={handleClose}
                    sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, bgcolor: '#0073EA', '&:hover': { bgcolor: '#005bb8' } }}
                  >
                    Done
                  </Button>
                </>
              )}
            </Box>
          </Box>

          {/* Right — Dataset Requirements */}
          <Box>
            <Paper elevation={0} sx={{ p: 2.5, borderRadius: 2, border: `1px solid ${theme.palette.divider}` }}>
              <Box display="flex" alignItems="center" gap={1} mb={1.5}>
                <InfoOutlinedIcon sx={{ fontSize: 20, color: 'primary.main' }} />
                <Typography variant="subtitle1" fontWeight={700}>Dataset Requirements</Typography>
              </Box>

              <Alert severity="info" sx={{ mb: 2, borderRadius: 1, fontSize: '0.78rem' }}>
                Plain images import fine on their own — data.yaml is only needed if you want labels imported too.
              </Alert>

              <Accordion disableGutters elevation={0} sx={{ border: `1px solid ${theme.palette.divider}`, borderRadius: 1, '&:before': { display: 'none' } }}>
                <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                  <Box display="flex" alignItems="center" gap={1}>
                    <FolderIcon sx={{ fontSize: 18 }} />
                    <Typography variant="body2" fontWeight={600}>Folder Structure</Typography>
                  </Box>
                </AccordionSummary>
                <AccordionDetails>
                  <Paper
                    variant="outlined"
                    sx={{ p: 1.5, bgcolor: theme.palette.mode === 'dark' ? '#0a0a0a' : '#fafafa', fontFamily: 'monospace', fontSize: '11px', borderRadius: 1 }}
                  >
                    <pre style={{ margin: 0, color: theme.palette.text.primary }}>
{`dataset.zip
data.yaml
images/train/*.jpg
images/valid/*.jpg
labels/train/*.txt
labels/valid/*.txt`}
                    </pre>
                  </Paper>
                </AccordionDetails>
              </Accordion>

              <Divider sx={{ my: 2 }} />

              <Typography variant="subtitle2" fontWeight={600} mb={1}>File Requirements:</Typography>
              <List dense disablePadding>
                <ListItem disableGutters>
                  <ListItemIcon sx={{ minWidth: 32 }}><InsertDriveFileIcon sx={{ fontSize: 16, color: '#2196f3' }} /></ListItemIcon>
                  <ListItemText primary="data.yaml" secondary="Dataset config (optional — for labels)" primaryTypographyProps={{ fontSize: '0.82rem' }} secondaryTypographyProps={{ fontSize: '0.7rem' }} />
                </ListItem>
                <ListItem disableGutters>
                  <ListItemIcon sx={{ minWidth: 32 }}><ImageIcon sx={{ fontSize: 16, color: '#4caf50' }} /></ListItemIcon>
                  <ListItemText primary="images/" secondary="JPG, PNG (RGB images)" primaryTypographyProps={{ fontSize: '0.82rem' }} secondaryTypographyProps={{ fontSize: '0.7rem' }} />
                </ListItem>
                <ListItem disableGutters>
                  <ListItemIcon sx={{ minWidth: 32 }}><InsertDriveFileIcon sx={{ fontSize: 16, color: '#ff9800' }} /></ListItemIcon>
                  <ListItemText primary="labels/" secondary="TXT (YOLO format annotations)" primaryTypographyProps={{ fontSize: '0.82rem' }} secondaryTypographyProps={{ fontSize: '0.7rem' }} />
                </ListItem>
              </List>

              <Divider sx={{ my: 2 }} />

              <Typography variant="caption" fontWeight={700} display="block" mb={1}>data.yaml Example:</Typography>
              <Paper variant="outlined" sx={{ p: 1.25, bgcolor: theme.palette.mode === 'dark' ? '#0a0a0a' : '#fafafa', fontFamily: 'monospace', fontSize: '10.5px', borderRadius: 1 }}>
                <pre style={{ margin: 0, color: theme.palette.text.secondary }}>
{`train: ./train/images
val: ./val/images

nc: 2
names: ['person', 'car']`}
                </pre>
              </Paper>

              <Divider sx={{ my: 2 }} />

              <Typography variant="caption" fontWeight={700} display="block" mb={1}>Label Format (TXT):</Typography>
              <Paper variant="outlined" sx={{ p: 1.25, bgcolor: theme.palette.mode === 'dark' ? '#0a0a0a' : '#fafafa', fontFamily: 'monospace', fontSize: '10.5px', borderRadius: 1 }}>
                <pre style={{ margin: 0, color: theme.palette.text.secondary }}>
{`# class x_center y_center width height
0 0.5 0.5 0.3 0.4`}
                </pre>
              </Paper>
              <Typography variant="caption" color="text.secondary" display="block" mt={1}>
                * All coordinates normalized (0-1)
              </Typography>
            </Paper>
          </Box>
        </Box>
      </DialogContent>
    </Dialog>
  );
};

export default ImportZipDialog;
