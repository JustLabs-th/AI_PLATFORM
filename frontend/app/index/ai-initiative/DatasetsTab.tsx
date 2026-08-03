'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useAlertDialog } from '@/components/AlertDialog';
import { aiFetch } from '@/lib/aiAuth';
import {
  Box,
  Typography,
  Button,
  IconButton,
  Grid,
  Card,
  CardContent,
  CardMedia,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Autocomplete,
  CircularProgress,
  Pagination,
} from '@mui/material';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
import ImageIcon from '@mui/icons-material/Image';
import ArrowBackIcon from '@mui/icons-material/ArrowBackIos';
import RefreshIcon from '@mui/icons-material/Refresh';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import AddMediaDialog, { CapturedMedia } from './AddMediaDialog';
import ImportZipDialog from './ImportZipDialog';
import ArchiveIcon from '@mui/icons-material/Archive';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import { subscribeToJobProgress } from '@/lib/jobProgressStream';

interface Dataset {
  id: string;
  project_id: string;
  name: string;
  description: string;
  image_count: number;
  created_at: string;
  updated_at: string;
}

interface ImageRow {
  id: string;
  dataset_id: string;
  filename?: string;
  width?: number;
  height?: number;
  size_bytes?: number;
  content_type?: string;
  annotation_count: number;
  created_at: string;
}

// The current API uses normalized YOLO coordinates (bbox x/y are the centre).
// Older records may still contain absolute pixel coordinates, so the card
// renderer below detects and supports both formats.
interface ApiAnnotation {
  id: string;
  image_id: string;
  label_name?: string;
  bbox?: { x: number; y: number; w: number; h: number } | null;
  polygon?: { x: number; y: number }[] | null;
}

// Grid is xs=12 sm=6 md=4 lg=3 (up to 4 columns) — 5 "rows" worth at that
// widest layout.
const IMAGES_PER_PAGE = 20;

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return iso;
  }
}

function formatBytes(n?: number): string {
  if (!n && n !== 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

// Identical hash to LabelingTab.tsx's getColorFromName — same class name
// must produce the same color in both places, so a box drawn as e.g. "bolt"
// looks the same color here as it did on the labeling canvas.
function getColorFromName(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const h = hash % 360;
  return `hsl(${h}, 70%, 50%)`;
}

interface DatasetsTabProps {
  projectKey: string;
  // Whether this tab is the one currently showing (parent keeps every tab
  // mounted via display:none instead of unmounting on switch, to preserve
  // in-progress state) — used to refetch the open dataset's images/overlays
  // whenever this tab comes back into view, since it has no other reliable
  // way to know its already-fetched data went stale while hidden (e.g. new
  // annotations saved from the Image Labeling tab in the meantime).
  visible?: boolean;
  onOpenInLabeling?: (target: {
    datasetId: string;
    datasetName: string;
    imageId: string;
    filename?: string;
  }) => void;
}

interface ModelVersionOption {
  id: string;
  name?: string;
  version_num: number;
}

const DatasetsTab: React.FC<DatasetsTabProps> = ({ projectKey, visible, onOpenInLabeling }) => {
  const { showAlert, showConfirm, dialog: alertDialogEl } = useAlertDialog();

  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [loading, setLoading] = useState(true);
  // Total bytes across every image in a dataset — the Dataset object itself
  // has no such field, so this is summed client-side (metadata only, no
  // image bytes) in the background right after the list loads. Populates
  // progressively per-dataset rather than blocking the list from showing.
  const [datasetSizes, setDatasetSizes] = useState<Record<string, number>>({});

  const [openDialog, setOpenDialog] = useState(false);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [saving, setSaving] = useState(false);

  // Drill-down: viewing one dataset's images. Server-side paginated
  // (IMAGES_PER_PAGE at a time) — this is what actually makes a dataset with
  // thousands of images open instantly instead of firing that many parallel
  // byte-fetch requests: only the CURRENT page's images ever get their bytes
  // (and annotations) fetched at all.
  const [openDataset, setOpenDataset] = useState<Dataset | null>(null);
  const [images, setImages] = useState<ImageRow[]>([]);
  const [imagesLoading, setImagesLoading] = useState(false);
  const [imagesPage, setImagesPage] = useState(1);
  const [imageUrls, setImageUrls] = useState<Record<string, string>>({});
  const [pendingImageIds, setPendingImageIds] = useState<Set<string>>(new Set());
  // Full annotation geometry per image (not just label names) — enough to
  // draw the actual bbox/polygon overlay on the thumbnail, matching what
  // Image Labeling shows.
  const [imageAnnotations, setImageAnnotations] = useState<Record<string, ApiAnnotation[]>>({});
  // Real pixel dimensions read off the loaded image bytes (naturalWidth/
  // naturalHeight) — the list API's own width/height fields come back empty
  // for these images (confirmed: the card used to show "Unknown" for them),
  // so bbox/polygon math (which is normalized 0-1 relative to actual pixel
  // size) can't rely on img.width/img.height from the API at all.
  const [imageDims, setImageDims] = useState<Record<string, { width: number; height: number }>>({});
  const objectUrlsRef = useRef<string[]>([]);
  const imagesRef = useRef<ImageRow[]>([]);
  useEffect(() => { imagesRef.current = images; }, [images]);

  // This tab stays mounted (display:none, not unmounted) when the user
  // switches to Image Labeling — so if they edit/delete a box there and come
  // back, this tab's already-fetched imageAnnotations for that image would
  // otherwise still show the old boxes. LabelingTab dispatches this event
  // after every server-confirmed annotation change; if the affected image
  // happens to be on the currently-open page, refetch just that image's
  // annotations so the overlay stays correct without a full page reload.
  useEffect(() => {
    const onChanged = (e: Event) => {
      const imageId = (e as CustomEvent<{ imageId: string }>).detail?.imageId;
      if (!imageId || !imagesRef.current.some((img) => img.id === imageId)) return;
      aiFetch(`/images/${imageId}/annotations`)
        .then((res) => (res.ok ? res.json() : null))
        .then((body) => {
          if (!body) return;
          const anns: ApiAnnotation[] = body.data || [];
          setImageAnnotations((prev) => ({ ...prev, [imageId]: anns }));
          setImages((prev) => prev.map((img) => (img.id === imageId ? { ...img, annotation_count: anns.length } : img)));
        })
        .catch(() => {});
    };
    window.addEventListener("datasetImageAnnotationsChanged", onChanged);
    return () => window.removeEventListener("datasetImageAnnotationsChanged", onChanged);
  }, []);

  // Captures from AddMediaDialog (image/video-frame/rtsp-frame), shown here
  // while they're being uploaded to the dataset via POST
  // /v1/datasets/{id}/images/upload — 'uploading' cards disappear once the
  // real image lands in `images` via a page reload; 'error' ones stay so the
  // user can retry or remove them.
  interface StagedUpload { id: string; file: File; previewUrl: string; source: 'image' | 'video' | 'rtsp'; status: 'uploading' | 'error'; error?: string; }
  const [stagedUploads, setStagedUploads] = useState<StagedUpload[]>([]);
  const [addMediaOpen, setAddMediaOpen] = useState(false);
  const [importZipOpen, setImportZipOpen] = useState(false);
  const [autoLabelOpen, setAutoLabelOpen] = useState(false);
  const [autoLabelDataset, setAutoLabelDataset] = useState<Dataset | null>(null);
  const [modelVersions, setModelVersions] = useState<ModelVersionOption[]>([]);
  const [selectedModelVersionId, setSelectedModelVersionId] = useState('');
  const [autoLabelRunning, setAutoLabelRunning] = useState(false);
  const [autoLabelProgress, setAutoLabelProgress] = useState(0);
  const autoLabelCleanupRef = useRef<(() => void) | null>(null);

  const revokeImageUrls = () => {
    objectUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
    objectUrlsRef.current = [];
  };

  useEffect(() => {
    return () => {
      revokeImageUrls();
      autoLabelCleanupRef.current?.();
    };
  }, []);

  const openAutoLabelDialog = async (dataset: Dataset) => {
    setAutoLabelDataset(dataset);
    setSelectedModelVersionId('');
    setAutoLabelProgress(0);
    setAutoLabelOpen(true);
    try {
      const res = await aiFetch(`/projects/${projectKey}/models`);
      const body = await res.json();
      setModelVersions(res.ok && Array.isArray(body?.data) ? body.data : []);
    } catch {
      setModelVersions([]);
    }
  };

  const handleAutoLabelDataset = async () => {
    if (!autoLabelDataset || !selectedModelVersionId || autoLabelRunning) return;
    setAutoLabelRunning(true);
    setAutoLabelProgress(0);
    try {
      const res = await aiFetch(`/projects/${projectKey}/jobs`, {
        method: 'POST',
        body: {
          job_type: 'predict',
          model_version_id: selectedModelVersionId,
          dataset_id: autoLabelDataset.id,
          // This is the real auto-label feature — unlike the Model Testing
          // tab's "Test" button, detections here are meant to be written
          // into the dataset as real annotations.
          save_annotations: true,
        },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to start auto-label');
      const jobId = body?.data?.id;
      if (!jobId) throw new Error('Auto-label job did not return an id');
      autoLabelCleanupRef.current = subscribeToJobProgress(jobId, async (event) => {
        if (event.type === 'progress') {
          setAutoLabelProgress(event.progress);
          return;
        }
        autoLabelCleanupRef.current?.();
        autoLabelCleanupRef.current = null;
        setAutoLabelRunning(false);
        if (event.type === 'complete') {
          setAutoLabelProgress(100);
          setAutoLabelOpen(false);
          if (openDataset?.id === autoLabelDataset.id) {
            await loadImagesPage(openDataset, imagesPage);
          }
          await showAlert(`Auto-label completed for "${autoLabelDataset.name}".`);
        } else {
          await showAlert(event.error || 'Auto-label failed.');
        }
      });
    } catch (error: any) {
      setAutoLabelRunning(false);
      await showAlert(error?.message || 'Failed to start auto-label.');
    }
  };

  // Background, non-blocking: sums size_bytes across every image in each
  // dataset (metadata only, paginated — never fetches image bytes) so the
  // list can show a total KB/MB per card without holding up the initial
  // dataset list render.
  const computeDatasetSizes = async (list: Dataset[]) => {
    list.forEach((ds) => {
      (async () => {
        try {
          const PAGE = 100;
          let offset = 0;
          let total = 0;
          for (;;) {
            const res = await aiFetch(`/projects/${projectKey}/datasets/${ds.id}/images?limit=${PAGE}&offset=${offset}`);
            if (!res.ok) break;
            const body = await res.json();
            const rows: ImageRow[] = body.data || [];
            total += rows.reduce((sum, r) => sum + (r.size_bytes || 0), 0);
            if (rows.length < PAGE) break;
            offset += PAGE;
          }
          setDatasetSizes((prev) => ({ ...prev, [ds.id]: total }));
        } catch {
          // best-effort — that card just shows no size badge
        }
      })();
    });
  };

  const fetchDatasets = async () => {
    try {
      setLoading(true);
      const res = await aiFetch(`/projects/${projectKey}/datasets`);
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to load datasets');
      const list: Dataset[] = body.data || [];
      setDatasets(list);
      computeDatasetSizes(list);
    } catch (error: any) {
      console.error('Fetch datasets error:', error);
      await showAlert(error?.message || 'Failed to load datasets.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchDatasets();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey]);

  const handleOpenDialog = () => {
    setFormName('');
    setFormDescription('');
    setOpenDialog(true);
  };

  const handleCreate = async () => {
    if (!formName.trim() || !formDescription.trim()) return;
    setSaving(true);
    try {
      const res = await aiFetch(`/projects/${projectKey}/datasets`, {
        method: 'POST',
        body: { name: formName.trim(), description: formDescription.trim() },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to create dataset');
      setDatasets((prev) => [body.data as Dataset, ...prev]);
      setOpenDialog(false);
    } catch (error: any) {
      console.error('Create dataset error:', error);
      await showAlert(error?.message || 'Failed to create dataset.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDataset = async (dataset: Dataset) => {
    if (
      !(await showConfirm(
        `Delete dataset "${dataset.name}"? This permanently deletes every image and annotation inside it. Already-trained models are unaffected. This cannot be undone.`
      ))
    )
      return;
    try {
      const res = await aiFetch(`/projects/${projectKey}/datasets/${dataset.id}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || body?.title || 'Delete failed');
      }
      setDatasets((prev) => prev.filter((d) => d.id !== dataset.id));
    } catch (error: any) {
      console.error('Delete dataset error:', error);
      await showAlert(error?.message || 'Failed to delete dataset.');
    }
  };

  const clearStagedUploads = () => {
    setStagedUploads((prev) => {
      prev.forEach((s) => URL.revokeObjectURL(s.previewUrl));
      return [];
    });
  };

  // Uploads one staged file to the currently-open dataset via
  // POST /v1/datasets/{id}/images/upload (multipart, field name "image").
  // On success the staged card is dropped and the current page is reloaded
  // from the server so the new image shows up with real metadata (id, size,
  // dimensions) instead of trying to fake that data client-side.
  const uploadStagedItem = async (item: StagedUpload) => {
    if (!openDataset) return;
    const dataset = openDataset;
    try {
      const formData = new FormData();
      formData.append('image', item.file);
      const res = await aiFetch(`/projects/${projectKey}/datasets/${dataset.id}/images/upload`, {
        method: 'POST',
        body: formData,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Upload failed');
      setStagedUploads((prev) => {
        const target = prev.find((s) => s.id === item.id);
        if (target) URL.revokeObjectURL(target.previewUrl);
        return prev.filter((s) => s.id !== item.id);
      });
      setDatasets((prev) => prev.map((d) => (d.id === dataset.id ? { ...d, image_count: d.image_count + 1 } : d)));
      // Reload the page currently being viewed so the new image appears with
      // real server data — cheap since it's bounded to IMAGES_PER_PAGE.
      loadImagesPage(dataset, imagesPage);
    } catch (error: any) {
      setStagedUploads((prev) =>
        prev.map((s) => (s.id === item.id ? { ...s, status: 'error', error: error?.message || 'Upload failed' } : s))
      );
    }
  };

  const handleAddStagedMedia = (items: CapturedMedia[]) => {
    const additions: StagedUpload[] = items.map((it) => ({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      file: it.file,
      previewUrl: URL.createObjectURL(it.file),
      source: it.source,
      status: 'uploading',
    }));
    setStagedUploads((prev) => [...additions, ...prev]);
    additions.forEach((item) => uploadStagedItem(item));
  };

  const handleRemoveStaged = (id: string) => {
    setStagedUploads((prev) => {
      const target = prev.find((s) => s.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((s) => s.id !== id);
    });
  };

  const handleRetryStaged = (item: StagedUpload) => {
    setStagedUploads((prev) => prev.map((s) => (s.id === item.id ? { ...s, status: 'uploading', error: undefined } : s)));
    uploadStagedItem(item);
  };

  // Server-side paginated (IMAGES_PER_PAGE at a time) — only the images on
  // the requested page ever get their bytes/annotations fetched, so a
  // dataset with thousands of images opens instantly instead of firing
  // thousands of parallel requests.
  const loadImagesPage = async (dataset: Dataset, page: number) => {
    revokeImageUrls();
    setImageUrls({});
    setImageAnnotations({});
    setImageDims({});
    setImages([]);
    setImagesLoading(true);
    try {
      const offset = (page - 1) * IMAGES_PER_PAGE;
      const res = await aiFetch(
        `/projects/${projectKey}/datasets/${dataset.id}/images?limit=${IMAGES_PER_PAGE}&offset=${offset}`
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to load images');
      const rows: ImageRow[] = body.data || [];
      setImages(rows);
      setImagesLoading(false);
      setPendingImageIds(new Set(rows.map((img) => img.id)));

      // Fetch each image's actual bytes (best-effort, in parallel) and turn
      // them into local blob URLs — the API requires a Bearer token, so a
      // plain <img src="..."> can't hit it directly. Bounded to this page's
      // images only (at most IMAGES_PER_PAGE), never the whole dataset.
      await Promise.all(
        rows.map(async (img) => {
          try {
            const imgRes = await aiFetch(`/images/${img.id}/data`);
            if (!imgRes.ok) return;
            const blob = await imgRes.blob();
            const url = URL.createObjectURL(blob);
            objectUrlsRef.current.push(url);
            setImageUrls((prev) => ({ ...prev, [img.id]: url }));
            // The list API's own width/height fields come back empty for
            // these images — measure the actual decoded pixel size instead,
            // since bbox/polygon coordinates are normalized 0-1 relative to
            // real pixel dimensions.
            const probe = new Image();
            probe.onload = () => {
              setImageDims((prev) => ({ ...prev, [img.id]: { width: probe.naturalWidth, height: probe.naturalHeight } }));
            };
            probe.src = url;
          } catch {
            // best-effort — that card just falls back to the icon placeholder
          } finally {
            setPendingImageIds((prev) => {
              const next = new Set(prev);
              next.delete(img.id);
              return next;
            });
          }
        })
      );

      // Full annotation geometry (bbox/polygon) so the actual boxes can be
      // drawn on the card, same as Image Labeling. Used to skip this for
      // images whose list-response annotation_count was 0 (as a "free"
      // optimization since the count came back with the list already) —
      // but that counter can lag behind a just-saved annotation (e.g. a
      // denormalized column that hasn't caught up yet), which silently
      // left freshly-labeled images with no overlay here. Fetching for
      // every image on the page is cheap (bounded to IMAGES_PER_PAGE) and
      // removes the dependency on that counter being fresh.
      await Promise.all(
        rows.map(async (img) => {
          try {
            const annRes = await aiFetch(`/images/${img.id}/annotations`);
            if (!annRes.ok) return;
            const annBody = await annRes.json();
            const anns: ApiAnnotation[] = annBody.data || [];
            if (anns.length > 0) setImageAnnotations((prev) => ({ ...prev, [img.id]: anns }));
          } catch {
            // best-effort — that card just shows no overlay
          }
        })
      );
    } catch (error: any) {
      console.error('Fetch images error:', error);
      await showAlert(error?.message || 'Failed to load images.');
      setImagesLoading(false);
    }
  };

  // Re-fetch the open dataset's images (bytes, dims, annotation overlays)
  // whenever this tab is switched back into view. The cross-tab
  // "datasetImageAnnotationsChanged" event above patches individual images
  // in place for near-instant updates, but this is the safety net: it
  // doesn't depend on that event having fired/matched correctly, it just
  // makes sure whatever's on screen is never more stale than "as of the
  // last time you actually looked at this tab".
  const prevVisibleRef = useRef(visible);
  useEffect(() => {
    const becameVisible = visible && !prevVisibleRef.current;
    prevVisibleRef.current = visible;
    if (becameVisible && openDataset) {
      loadImagesPage(openDataset, imagesPage);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const openImages = (dataset: Dataset) => {
    clearStagedUploads();
    setOpenDataset(dataset);
    setImagesPage(1);
    loadImagesPage(dataset, 1);
  };

  const handleImagesPageChange = (_: React.ChangeEvent<unknown>, page: number) => {
    if (!openDataset) return;
    setImagesPage(page);
    loadImagesPage(openDataset, page);
  };

  const handleDeleteImage = async (image: ImageRow) => {
    if (!(await showConfirm(`Delete image "${image.filename || image.id}"? This cannot be undone.`))) return;
    try {
      const res = await aiFetch(`/images/${image.id}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || body?.title || 'Delete failed');
      }
      setImages((prev) => prev.filter((i) => i.id !== image.id));
      setImageUrls((prev) => {
        const { [image.id]: removedUrl, ...rest } = prev;
        if (removedUrl) URL.revokeObjectURL(removedUrl);
        return rest;
      });
      setImageAnnotations((prev) => {
        const { [image.id]: _removed, ...rest } = prev;
        return rest;
      });
      setImageDims((prev) => {
        const { [image.id]: _removedDims, ...rest } = prev;
        return rest;
      });
      setDatasets((prev) => prev.map((d) => (d.id === openDataset?.id ? { ...d, image_count: Math.max(0, d.image_count - 1) } : d)));
    } catch (error: any) {
      console.error('Delete image error:', error);
      await showAlert(error?.message || 'Failed to delete image.');
    }
  };

  const handleDeleteAllImages = async () => {
    if (images.length === 0 || !openDataset) return;
    if (!(await showConfirm(`Delete all ${images.length} image(s) on this page in "${openDataset.name}"? This cannot be undone.`))) return;
    const targets = images;
    const results = await Promise.allSettled(
      targets.map((image) => aiFetch(`/images/${image.id}`, { method: 'DELETE' }))
    );
    const deletedIds = new Set<string>();
    results.forEach((r, i) => {
      if (r.status === 'fulfilled' && (r.value.ok || r.value.status === 404)) deletedIds.add(targets[i].id);
    });
    setImages((prev) => prev.filter((i) => !deletedIds.has(i.id)));
    setImageUrls((prev) => {
      const next = { ...prev };
      deletedIds.forEach((id) => {
        if (next[id]) URL.revokeObjectURL(next[id]);
        delete next[id];
      });
      return next;
    });
    setImageAnnotations((prev) => {
      const next = { ...prev };
      deletedIds.forEach((id) => delete next[id]);
      return next;
    });
    const dataset = openDataset;
    setDatasets((prev) => prev.map((d) => (d.id === dataset.id ? { ...d, image_count: Math.max(0, d.image_count - deletedIds.size) } : d)));
    if (deletedIds.size < targets.length) {
      await showAlert(`Deleted ${deletedIds.size} of ${targets.length} images — some failed, try again.`);
    }
    // Backfill this page from what follows it now that some rows were removed.
    loadImagesPage(dataset, imagesPage);
  };

  if (openDataset) {
    return (
      <Box>
        <Box display="flex" alignItems="center" gap={1} mb={2}>
          <IconButton
            size="small"
            onClick={() => {
              revokeImageUrls();
              clearStagedUploads();
              setImageUrls({});
              setOpenDataset(null);
            }}
          >
            <ArrowBackIcon fontSize="small" />
          </IconButton>
          <Typography variant="h5" sx={{ fontWeight: 700, flex: 1 }}>
            {openDataset.name} — Images
          </Typography>
          <Button
            variant="outlined"
            size="small"
            startIcon={<AutoAwesomeIcon sx={{ fontSize: 16 }} />}
            onClick={() => openAutoLabelDialog(openDataset)}
            disabled={openDataset.image_count === 0 || autoLabelRunning}
            sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }}
          >
            Auto-label Dataset
          </Button>
          {images.length > 0 && (
            <Button
              variant="outlined"
              color="error"
              size="small"
              startIcon={<DeleteSweepIcon sx={{ fontSize: 16 }} />}
              onClick={handleDeleteAllImages}
              sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700 }}
            >
              Delete All
            </Button>
          )}
          <Button
            variant="contained"
            size="small"
            startIcon={<AddIcon sx={{ fontSize: 16 }} />}
            onClick={() => setAddMediaOpen(true)}
            sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 700, bgcolor: '#0073EA', '&:hover': { bgcolor: '#005bb8' } }}
          >
            Add Media
          </Button>
        </Box>
        <AddMediaDialog
          open={addMediaOpen}
          onClose={() => setAddMediaOpen(false)}
          onAdd={handleAddStagedMedia}
          projectKey={projectKey}
          datasetId={openDataset.id}
          onDatasetCaptured={async () => {
            setDatasets((prev) => prev.map((dataset) =>
              dataset.id === openDataset.id ? { ...dataset, image_count: dataset.image_count + 1 } : dataset));
            await loadImagesPage(openDataset, imagesPage);
          }}
        />
        <Dialog
          open={autoLabelOpen}
          onClose={() => !autoLabelRunning && setAutoLabelOpen(false)}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle>Auto-label entire dataset</DialogTitle>
          <DialogContent sx={{ pt: '12px !important' }}>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Run a model over all {autoLabelDataset?.image_count || 0} images in
              &quot;{autoLabelDataset?.name}&quot;.
            </Typography>
            <Autocomplete
              options={modelVersions}
              value={modelVersions.find((model) => model.id === selectedModelVersionId) || null}
              onChange={(_, model) => setSelectedModelVersionId(model?.id || '')}
              getOptionLabel={(model) => model.name || `v${model.version_num}`}
              isOptionEqualToValue={(a, b) => a.id === b.id}
              disabled={autoLabelRunning}
              noOptionsText="No model versions available"
              renderInput={(params) => <TextField {...params} label="Model version" />}
            />
            {autoLabelRunning && (
              <Typography variant="caption" color="primary" sx={{ display: 'block', mt: 2 }}>
                Processing dataset… {autoLabelProgress}%
              </Typography>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setAutoLabelOpen(false)} disabled={autoLabelRunning}>
              Cancel
            </Button>
            <Button
              variant="contained"
              onClick={handleAutoLabelDataset}
              disabled={!selectedModelVersionId || autoLabelRunning}
              startIcon={autoLabelRunning ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeIcon />}
            >
              {autoLabelRunning ? `Auto-labeling ${autoLabelProgress}%` : 'Start Auto-label'}
            </Button>
          </DialogActions>
        </Dialog>
        {imagesLoading ? (
          <CenteredSpinner size={28} />
        ) : images.length === 0 && stagedUploads.length === 0 ? (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 'calc(100vh - 260px)', // center within the actual remaining viewport, not just a fraction of it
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
          <Typography color="text.secondary" sx={{ fontSize: '0.85rem' }}>
            No datasets yet — create your first one.
          </Typography>
        </Box>
        ) : (
          <Grid container spacing={0.5}>
            {stagedUploads.map((s) => (
              <Grid
                key={s.id}
                size={{
                  xs: 12,
                  sm: 6,
                  md: 4,
                  lg: 3
                }}>
                <Card
                  sx={{
                    position: 'relative',
                    borderRadius: 0,
                    boxShadow: 'none',
                    overflow: 'hidden',
                    height: 200,
                  }}
                >
                  <CardMedia
                    component="img"
                    image={s.previewUrl}
                    alt={s.file.name}
                    sx={{ height: '100%', width: '100%', objectFit: 'cover', opacity: s.status === 'uploading' ? 0.5 : 1 }}
                  />
                  {s.status === 'uploading' && (
                    <Box
                      sx={{
                        position: 'absolute', inset: 0, display: 'flex',
                        alignItems: 'center', justifyContent: 'center',
                      }}
                    >
                      <CenteredSpinner size={28} />
                    </Box>
                  )}
                  <Box
                    sx={{
                      position: 'absolute', top: 6, left: 6,
                      bgcolor: s.status === 'error' ? '#d32f2f' : '#ff9800', color: s.status === 'error' ? '#fff' : '#000',
                      fontSize: '0.62rem', fontWeight: 800,
                      px: 0.75, py: 0.25, borderRadius: '4px',
                      textTransform: 'uppercase', letterSpacing: 0.3,
                      display: 'flex', alignItems: 'center', gap: 0.4,
                    }}
                  >
                    {s.status === 'error' ? (<><ErrorOutlineIcon sx={{ fontSize: 12 }} /> Failed</>) : `Uploading · ${s.source}`}
                  </Box>
                  <Box
                    sx={{
                      position: 'absolute', bottom: 0, left: 0, right: 0,
                      bgcolor: 'rgba(0, 0, 0, 0.55)', px: 1.5, py: 1,
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    }}
                  >
                    <Typography sx={{
                      fontSize: '0.85rem', fontWeight: 700, color: '#fff',
                      whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                    }}>
                      {s.status === 'error' ? (s.error || 'Upload failed') : s.file.name}
                    </Typography>
                    <Box sx={{ display: 'flex', gap: 0.5, flexShrink: 0 }}>
                      {s.status === 'error' && (
                        <IconButton
                          size="small"
                          onClick={() => handleRetryStaged(s)}
                          sx={{ color: '#fff', bgcolor: 'rgba(255,255,255,0.2)', '&:hover': { bgcolor: 'rgba(0,115,234,0.85)' } }}
                        >
                          <RefreshIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      )}
                      <IconButton
                        size="small"
                        onClick={() => handleRemoveStaged(s.id)}
                        sx={{ color: '#fff', bgcolor: 'rgba(255,255,255,0.2)', '&:hover': { bgcolor: 'rgba(211,47,47,0.85)' } }}
                      >
                        <DeleteIcon sx={{ fontSize: 16 }} />
                      </IconButton>
                    </Box>
                  </Box>
                </Card>
              </Grid>
            ))}
            {images.map((img) => (
              <Grid
                key={img.id}
                size={{
                  xs: 12,
                  sm: 6,
                  md: 4,
                  lg: 3
                }}>
                <Card
                  onClick={() =>
                    onOpenInLabeling?.({
                      datasetId: openDataset.id,
                      datasetName: openDataset.name,
                      imageId: img.id,
                      filename: img.filename,
                    })
                  }
                  sx={{
                    position: 'relative',
                    borderRadius: 0,
                    boxShadow: 'none',
                    overflow: 'hidden',
                    height: 200,
                    cursor: onOpenInLabeling ? 'pointer' : 'default',
                    transition: 'transform 0.15s ease, box-shadow 0.15s ease',
                    '&:hover': onOpenInLabeling
                      ? { transform: 'translateY(-2px)', boxShadow: 3 }
                      : undefined,
                  }}
                >
                  {/* รูปภาพเต็มกล่อง + overlay กล่อง bbox/polygon ที่เคยลากไว้ */}
                  {imageUrls[img.id] ? (
                    <Box sx={{ position: 'relative', height: '100%', width: '100%', bgcolor: '#000' }}>
                      <CardMedia
                        component="img"
                        image={imageUrls[img.id]}
                        alt={img.filename || img.id}
                        sx={{
                          height: '100%',
                          width: '100%',
                          objectFit: 'contain',
                        }}
                      />
                      {imageAnnotations[img.id] && imageDims[img.id] && (() => {
                        const dims = imageDims[img.id];
                        const strokeW = Math.max(1, dims.width * 0.004);
                        return (
                          <Box
                            component="svg"
                            viewBox={`0 0 ${dims.width} ${dims.height}`}
                            preserveAspectRatio="xMidYMid meet"
                            sx={{ position: 'absolute', inset: 0, height: '100%', width: '100%', pointerEvents: 'none' }}
                          >
                            {imageAnnotations[img.id].map((a) => {
                              const color = getColorFromName(a.label_name || 'Unlabeled');
                              if (a.polygon && a.polygon.length > 0) {
                                const normalized = a.polygon.every(
                                  (p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1
                                );
                                const pts = a.polygon
                                  .map((p) =>
                                    normalized
                                      ? `${p.x * dims.width},${p.y * dims.height}`
                                      : `${p.x},${p.y}`
                                  )
                                  .join(' ');
                                return (
                                  <polygon
                                    key={a.id}
                                    points={pts}
                                    fill="none"
                                    stroke={color}
                                    strokeWidth={strokeW}
                                  />
                                );
                              }
                              if (a.bbox) {
                                const b = a.bbox;
                                const normalized =
                                  b.x >= 0 && b.x <= 1 &&
                                  b.y >= 0 && b.y <= 1 &&
                                  b.w >= 0 && b.w <= 1 &&
                                  b.h >= 0 && b.h <= 1;
                                const width = normalized ? b.w * dims.width : b.w;
                                const height = normalized ? b.h * dims.height : b.h;
                                const x = normalized ? b.x * dims.width - width / 2 : b.x;
                                const y = normalized ? b.y * dims.height - height / 2 : b.y;
                                return (
                                  <rect
                                    key={a.id}
                                    x={x}
                                    y={y}
                                    width={width}
                                    height={height}
                                    fill="none"
                                    stroke={color}
                                    strokeWidth={strokeW}
                                  />
                                );
                              }
                              return null;
                            })}
                          </Box>
                        );
                      })()}
                    </Box>
                  ) : (
                    <Box
                      sx={{
                        height: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        bgcolor: '#e0e0e0',
                      }}
                    >
                      {pendingImageIds.has(img.id) ? (
                        <CenteredSpinner size={22} />
                      ) : (
                        <ImageIcon sx={{ fontSize: '2rem', color: 'text.disabled' }} />
                      )}
                    </Box>
                  )}

                  {/* แถบแถบสีดำทึบโปร่งแสง ตัดขอบชัดเจน */}
                  <Box
                    sx={{
                      position: 'absolute',
                      bottom: 0,
                      left: 0,
                      right: 0,
                      bgcolor: 'rgba(0, 0, 0, 0.55)',
                      px: 1.5,
                      py: 1,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    {/* ขนาดไฟล์ — ไม่แสดงชื่อไฟล์/UUID ตามที่ขอ */}
                    <Box sx={{ minWidth: 0, mr: 1 }}>
                      <Typography
                        sx={{
                          fontSize: '0.85rem',
                          fontWeight: 700,
                          color: '#ffffff',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {formatBytes(img.size_bytes)}
                      </Typography>
                    </Box>

                    {/* ปุ่มวงกลมโปร่งแสงด้านขวา */}
                    <IconButton
                      size="small"
                      onClick={(event) => {
                        event.stopPropagation();
                        handleDeleteImage(img);
                      }}
                      sx={{
                        color: '#ffffff',
                        bgcolor: 'rgba(255, 255, 255, 0.2)',
                        '&:hover': {
                          bgcolor: 'rgba(255, 255, 255, 0.35)',
                        },
                        p: 0.75,
                      }}
                    >
                      <DeleteIcon sx={{ fontSize: '1.1rem' }} />
                    </IconButton>
                  </Box>
                </Card>
              </Grid>
            ))}
          </Grid>
        )}
        {Math.ceil(openDataset.image_count / IMAGES_PER_PAGE) > 1 && (
          <Box display="flex" justifyContent="center" mt={3}>
            <Pagination
              page={imagesPage}
              count={Math.ceil(openDataset.image_count / IMAGES_PER_PAGE)}
              onChange={handleImagesPageChange}
              color="primary"
              shape="rounded"
              disabled={imagesLoading}
            />
          </Box>
        )}
        {alertDialogEl}
      </Box>
    );
  }

  return (
    <Box>
      <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={3} gap={2}>
        <Box>
{/*           <Typography variant="h5" sx={{ fontWeight: 700 }}>
            Datasets
          </Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.5 }}>
            Group images into named datasets, ready to split for a training job
          </Typography> */}
        </Box>
        {datasets.length > 0 && (
          <Box display="flex" gap={1} flexShrink={0}>
            <Button
              variant="outlined"
              size="small"
              startIcon={<ArchiveIcon sx={{ fontSize: '1rem' }} />}
              onClick={() => setImportZipOpen(true)}
              sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 600, fontSize: '0.8rem' }}
            >
              Import ZIP
            </Button>
            <Button
              variant="contained"
              color="success"
              size="small"
              startIcon={<AddIcon sx={{ fontSize: '1rem' }} />}
              onClick={handleOpenDialog}
              sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 600, fontSize: '0.8rem', boxShadow: 'none', '&:hover': { boxShadow: 'none' } }}
            >
              New Dataset
            </Button>
          </Box>
        )}

      </Box>
      <ImportZipDialog
        open={importZipOpen}
        onClose={() => setImportZipOpen(false)}
        projectKey={projectKey}
        datasets={datasets.map((d) => ({ id: d.id, name: d.name, description: d.description, image_count: d.image_count, size_bytes: datasetSizes[d.id] }))}
        onImported={fetchDatasets}
      />
      {loading ? (
        <CenteredSpinner size={28} />
      ) : datasets.length === 0 ? (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 'calc(100vh - 260px)', // center within the actual remaining viewport, not just a fraction of it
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
          <Typography color="text.secondary" sx={{ fontSize: '0.85rem' }}>
            No datasets yet — create your first one.
          </Typography>

          <Box display="flex" gap={1} mt={2}>
            <Button
              variant="outlined"
              size="small"
              startIcon={<ArchiveIcon sx={{ fontSize: '1rem' }} />}
              onClick={() => setImportZipOpen(true)}
              sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 600, fontSize: '0.8rem' }}
            >
              Import ZIP
            </Button>
            <Button
              variant="contained"
              color="success"
              size="small"
              startIcon={<AddIcon sx={{ fontSize: '1rem' }} />}
              onClick={handleOpenDialog}
              sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 600, fontSize: '0.8rem', boxShadow: 'none', '&:hover': { boxShadow: 'none' } }}
            >
              New Dataset
            </Button>
          </Box>
        </Box>
      ) : (
        <Grid container spacing={2}>
          {datasets.map((dataset) => (
            <Grid
              key={dataset.id}
              size={{
                xs: 12,
                sm: 6,
                md: 4,
                lg: 3
              }}>
              <Card
                elevation={0}
                onClick={() => openImages(dataset)}
                sx={{
                  borderRadius: 2.5,
                  border: '1px solid',
                  borderColor: 'divider',
                  backgroundColor: 'background.paper',
                  height: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease-in-out',
                  '&:hover': {
                    borderColor: 'primary.main',
                    boxShadow: (theme) =>
                      theme.palette.mode === 'dark'
                        ? '0 8px 24px -4px rgba(0,0,0,0.5)'
                        : '0 8px 24px -4px rgba(0,0,0,0.08)',
                    transform: 'translateY(-2px)',
                    '& .delete-button': {
                      opacity: 1,
                    },
                  },
                }}
              >
                <CardContent sx={{ p: 2.25, pb: 1.5, flex: 1, display: 'flex', flexDirection: 'column' }}>
                  {/* Header: Icon Container + Title */}
                  <Box display="flex" alignItems="flex-start" gap={1.5} mb={1.25}>
                    <Box
                      sx={{
                        p: 1,
                        borderRadius: 1.5,
                        // ปรับสีพื้นหลังไอคอนอัตโนมัติตาม Dark/Light Mode
                        bgcolor: (theme) =>
                          theme.palette.mode === 'dark'
                            ? 'action.hover'
                            : 'primary.50',
                        color: 'warning.main',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0,
                      }}
                    >
                      <FolderOpenIcon sx={{ fontSize: '1.25rem' }} />
                    </Box>

                    <Typography
                      variant="subtitle1"
                      sx={{
                        fontSize: '0.92rem',
                        fontWeight: 600,
                        lineHeight: 1.3,
                        color: 'text.primary',
                        display: '-webkit-box',
                        WebkitLineClamp: 1,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                      }}
                    >
                      {dataset.name}
                    </Typography>
                  </Box>

                  {/* Description */}
                  <Typography
                    variant="body2"
                    sx={{
                      fontSize: '0.8rem',
                      color: 'text.secondary',
                      lineHeight: 1.5,
                      mb: 2,
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                      minHeight: '2.4em',
                    }}
                  >
                    {dataset.description || 'No description provided.'}
                  </Typography>

                  {/* Footer Meta Details */}
                  <Box
                    sx={{
                      mt: 'auto',
                      pt: 1.5,
                      borderTop: '1px solid',
                      borderColor: 'divider',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <Box display="flex" alignItems="center" flexWrap="wrap" gap={0.75}>
                      {/* Badge แสดงจำนวนรูป */}
                      <Box
                        component="span"
                        sx={{
                          px: 1,
                          py: 0.25,
                          borderRadius: 5,
                          fontSize: '0.72rem',
                          fontWeight: 600,
                          bgcolor: 'action.selected',
                          color: 'text.secondary',
                        }}
                      >
                        {dataset.image_count} {dataset.image_count === 1 ? 'img' : 'imgs'}
                      </Box>

                      {datasetSizes[dataset.id] !== undefined && (
                        <>
                          <Typography sx={{ fontSize: '0.72rem', color: 'text.disabled' }}>•</Typography>
                          <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary', fontWeight: 500 }}>
                            {formatBytes(datasetSizes[dataset.id])}
                          </Typography>
                        </>
                      )}

                      <Typography sx={{ fontSize: '0.72rem', color: 'text.disabled' }}>•</Typography>

                      <Typography sx={{ fontSize: '0.72rem', color: 'text.secondary', fontWeight: 500 }}>
                        {formatDate(dataset.created_at)}
                      </Typography>
                    </Box>

                    {/* Delete Button */}
                    <IconButton
                      className="delete-button"
                      size="small"
                      sx={{
                        opacity: 0.6,
                        transition: 'opacity 0.2s, background-color 0.2s',
                        p: 0.5,
                        color: 'text.secondary',
                        '&:hover': {
                          color: 'error.main',
                          bgcolor: (theme) =>
                            theme.palette.mode === 'dark'
                              ? 'rgba(244, 67, 54, 0.15)'
                              : 'error.50',
                        },
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteDataset(dataset);
                      }}
                    >
                      <DeleteIcon sx={{ fontSize: '1rem' }} />
                    </IconButton>
                  </Box>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      )}
      <Dialog
        open={openDialog}
        onClose={() => !saving && setOpenDialog(false)}
        maxWidth="sm"
        fullWidth
        PaperProps={{ sx: { borderRadius: '12px', border: '1px solid', borderColor: 'divider', backgroundImage: 'none' } }}
      >
        <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3 }}>
          <Typography component="div" variant="h6" fontWeight={800} sx={{ fontSize: '1.15rem' }}>
            New Dataset
          </Typography>
          <Typography component="div" variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            Create a new dataset to organize your training images.
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ px: 3, '& .MuiOutlinedInput-root': { borderRadius: '8px' } }}>
          <Box display="flex" flexDirection="column" gap={2.5} sx={{ mt: 0.5 }}>
            <TextField label="Name" size="small" fullWidth required autoFocus value={formName} onChange={(e) => setFormName(e.target.value)} />
            <TextField
              label="Description"
              size="small"
              fullWidth
              required
              multiline
              minRows={2}
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
            />
          </Box>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, pt: 2, gap: 0 }}>
          <Button onClick={() => setOpenDialog(false)} color="error" size="small" disabled={saving} sx={{ borderRadius: '8px', textTransform: 'none', fontWeight: 600 }}>
            Cancel
          </Button>
          <Button
            onClick={handleCreate}
            variant="contained"
            disableElevation
            size="small"
            disabled={!formName.trim() || !formDescription.trim() || saving}
            sx={{ minWidth: 100, borderRadius: '8px', textTransform: 'none', fontWeight: 700, bgcolor: '#0073EA', '&:hover': { bgcolor: '#005bb8' } }}
          >
            Create
          </Button>
        </DialogActions>
      </Dialog>
      {saving && <CenteredSpinner />}
      {alertDialogEl}
    </Box>
  );
};

export default DatasetsTab;
