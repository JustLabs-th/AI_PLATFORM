"use client";

import React, { useState, useRef, useEffect, useCallback } from "react";
import {
  useTheme,
  Typography,
  Box,
  Button,
  Paper,
  Divider,
  Stack,
  IconButton,
  TextField,
  Chip,
  Alert,
  ToggleButton,
  ToggleButtonGroup,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Pagination,
  Autocomplete,
} from "@mui/material";
import {
  Trash2,
  FolderOpen,
  Check,
  Undo,
  Save,
} from "lucide-react";
import FolderIcon from "@mui/icons-material/Folder";
import { showSnackbar } from "@/components/snackbar";
import { aiFetch } from "@/lib/aiAuth";
import { subscribeToJobProgress } from "@/lib/jobProgressStream";

// ===== TYPES =====

interface Point {
  x: number;
  y: number;
}

interface BboxLabel {
  type: "bbox";
  x: number;
  y: number;
  width: number;
  height: number;
  id: string;
  name: string;
  color?: string;
  // Present once this box has been saved to (or loaded from) the AI Service
  // API — lets delete/rename act on the server immediately instead of only
  // taking effect on the next full Save.
  serverId?: string;
}

interface PolygonLabel {
  type: "polygon";
  points: Point[];
  id: string;
  name: string;
  color?: string;
  serverId?: string;
}

type Label = BboxLabel | PolygonLabel;

interface ImageFileData {
  // Blob URL for the actual pixels — undefined until lazily fetched (see
  // handleSelectDataset/loadImageBytes). Kept lazy so selecting a dataset
  // with thousands of images only ever fetches metadata up front; the real
  // bytes for a given image are only pulled down once it's actually opened
  // or scrolled into view in the filmstrip.
  preview?: string;
  labels: Label[];
  // Real AI Service API image id — only set for images loaded via "Select
  // Dataset" (not locally-uploaded/video/RTSP captures, which have no
  // backend representation to save annotations against).
  imageId?: string;
}

// ===== AI Service API shapes (annotations + labels) =====
interface ApiAnnotation {
  id: string;
  image_id: string;
  label_id?: string;
  label_name?: string;
  bbox?: { x: number; y: number; w: number; h: number } | null;
  polygon?: { x: number; y: number }[] | null;
  source: string;
  created_at: string;
  updated_at: string;
}

interface ApiLabel {
  id: string;
  project_id: string;
  name: string;
  color?: string;
  created_at: string;
}

interface ModelVersionOption {
  id: string;
  name?: string;
  version_num: number;
}

// ===== HELPERS =====
const getColorFromName = (name: string) => {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const h = hash % 360;
  return `hsl(${h}, 70%, 50%)`;
};

// The editor keeps geometry in absolute canvas pixels. The API uses
// normalized YOLO coordinates, with bbox x/y representing the centre.
// Absolute coordinates are still accepted here for legacy records.
function annotationToLabel(a: ApiAnnotation, imageWidth: number, imageHeight: number): Label {
  const name = a.label_name || "Unlabeled";
  if (a.polygon && a.polygon.length > 0) {
    const normalized = a.polygon.every(
      (p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1
    );
    return {
      type: "polygon",
      id: a.id,
      serverId: a.id,
      name,
      points: a.polygon.map((p) => ({
        x: normalized ? p.x * imageWidth : p.x,
        y: normalized ? p.y * imageHeight : p.y,
      })),
    };
  }
  const b = a.bbox || { x: 0, y: 0, w: 0, h: 0 };
  const normalized =
    b.x >= 0 && b.x <= 1 &&
    b.y >= 0 && b.y <= 1 &&
    b.w >= 0 && b.w <= 1 &&
    b.h >= 0 && b.h <= 1;
  const width = normalized ? b.w * imageWidth : b.w;
  const height = normalized ? b.h * imageHeight : b.h;
  return {
    type: "bbox",
    id: a.id,
    serverId: a.id,
    name,
    x: normalized ? b.x * imageWidth - width / 2 : b.x,
    y: normalized ? b.y * imageHeight - height / 2 : b.y,
    width,
    height,
  };
}

function labelToAnnotationInput(l: Label, labelId: string, imageWidth: number, imageHeight: number) {
  if (l.type === "bbox") {
    return {
      label_id: labelId,
      source: "manual",
      bbox: {
        x: (l.x + l.width / 2) / imageWidth,
        y: (l.y + l.height / 2) / imageHeight,
        w: l.width / imageWidth,
        h: l.height / imageHeight,
      },
    };
  }
  return {
    label_id: labelId,
    source: "manual",
    polygon: l.points.map((p) => ({ x: p.x / imageWidth, y: p.y / imageHeight })),
  };
}

const LABELS_PER_PAGE = 8;
const LABEL_ITEM_HEIGHT = 65; // px — each label row's Paper (content + padding + margin-bottom)

const CanvasLabelEditor = React.memo(function CanvasLabelEditor({
  initialValue,
  options,
  xPercent,
  yPercent,
  placeAbove,
  onCommit,
  onCancel,
  onDelete,
}: {
  initialValue: string;
  options: string[];
  xPercent: number;
  yPercent: number;
  placeAbove: boolean;
  onCommit: (value: string) => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  // Deliberately local: typing must not re-render the full labeling screen,
  // its high-resolution canvas, or a potentially very large filmstrip.
  const [value, setValue] = useState(initialValue);
  const committedRef = useRef(false);

  const commit = (nextValue = value) => {
    if (committedRef.current) return;
    committedRef.current = true;
    onCommit(nextValue);
  };

  return (
    <Autocomplete
      freeSolo
      autoHighlight
      openOnFocus
      forcePopupIcon
      selectOnFocus
      clearOnBlur={false}
      handleHomeEndKeys
      options={options}
      inputValue={value}
      onInputChange={(_, nextValue) => setValue(nextValue)}
      onChange={(_, nextValue) => {
        if (typeof nextValue === "string" && nextValue.trim()) commit(nextValue);
      }}
      onBlur={() => commit()}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          committedRef.current = true;
          onCancel();
        }
      }}
      noOptionsText="No matching labels — press Enter to create"
      renderInput={(params) => (
        <TextField
          {...params}
          autoFocus
          size="small"
          placeholder="Type to filter labels"
          inputProps={{ ...params.inputProps, maxLength: 100 }}
          InputProps={{
            ...params.InputProps,
            endAdornment: (
              <>
                <IconButton
                  size="small"
                  aria-label="Delete box"
                  title="Delete box"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onClick={(event) => {
                    event.stopPropagation();
                    committedRef.current = true;
                    onDelete();
                  }}
                  sx={{
                    color: "#f87171",
                    p: 0.35,
                    mr: 0.25,
                    "&:hover": { bgcolor: "rgba(248,113,113,0.16)" },
                  }}
                >
                  <Trash2 size={14} />
                </IconButton>
                {params.InputProps.endAdornment}
              </>
            ),
          }}
        />
      )}
      sx={{
        position: "absolute",
        zIndex: 3,
        left: `${xPercent}%`,
        top: `${yPercent}%`,
        transform: placeAbove ? "translateY(-100%)" : "none",
        width: 180,
        maxWidth: "45%",
        lineHeight: 1.2,
        "& .MuiInputBase-root": {
          height: 34,
          bgcolor: "rgba(15, 23, 42, 0.94)",
          color: "#fff",
          borderRadius: 1,
        },
        "& .MuiInputBase-input": {
          py: 0.5,
          px: 1,
          fontSize: "0.8rem",
          fontWeight: 700,
        },
        "& fieldset": {
          borderColor: "#00e676 !important",
        },
      }}
    />
  );
});

interface LabelingOpenTarget {
  datasetId: string;
  datasetName: string;
  imageId: string;
  filename?: string;
  requestId: number;
}

export default function LabelingTab({
  projectKey,
  openTarget,
}: {
  projectKey: string;
  openTarget?: LabelingOpenTarget | null;
}) {
  const theme = useTheme();
  const greenPrimary = "#00e676";

  // Drawing states
  const [drawMode, setDrawMode] = useState<"bbox" | "polygon">("bbox");
  const [polygonPoints, setPolygonPoints] = useState<Point[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [inlineLabelEdit, setInlineLabelEdit] = useState<{
    imageName: string;
    labelId: string;
    value: string;
    x: number;
    y: number;
  } | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const interactionCanvasRef = useRef<HTMLCanvasElement>(null);
  const isDrawingRef = useRef(false);
  const startPosRef = useRef<Point>({ x: 0, y: 0 });
  const currentRectRef = useRef<BboxLabel | null>(null);
  const drawFrameRef = useRef<number | null>(null);
  const filmstripRef = useRef<HTMLDivElement>(null);

  useEffect(() => () => {
    if (drawFrameRef.current !== null) cancelAnimationFrame(drawFrameRef.current);
  }, []);

  // Image states
  const [imageFiles, setImageFiles] = useState<Record<string, ImageFileData>>({});
  const [selectedImageName, setSelectedImageName] = useState<string | null>(null);
  const [batchImageObject, setBatchImageObject] = useState<HTMLImageElement | null>(null);
  // Every blob URL ever created for a lazily-fetched image, so they can all
  // be revoked on unmount instead of leaking for the life of the tab.
  const imageObjectUrlsRef = useRef<string[]>([]);
  useEffect(() => () => { imageObjectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u)); }, []);
  // Guards against firing a duplicate fetch for the same image while its
  // first one is still in flight (e.g. rapid prev/next clicking).
  const loadingBytesRef = useRef<Set<string>>(new Set());
  // Shared by both the main-canvas selection effect and the filmstrip's
  // IntersectionObserver below. Kept as a ref (reassigned every render, not
  // wrapped in useCallback) so callers always see the latest imageFiles
  // without forcing the IntersectionObserver to be torn down and rebuilt
  // every time a single thumbnail finishes loading.
  const loadImageBytesRef = useRef<(name: string) => void>(() => {});
  loadImageBytesRef.current = (name: string) => {
    const entry = imageFiles[name];
    if (!entry || entry.preview || !entry.imageId || loadingBytesRef.current.has(name)) return;
    loadingBytesRef.current.add(name);
    aiFetch(`/images/${entry.imageId}/data`)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        imageObjectUrlsRef.current.push(url);
        setImageFiles((prev) => {
          const img = prev[name];
          if (!img) return prev;
          return { ...prev, [name]: { ...img, preview: url } };
        });
      })
      .catch(() => {})
      .finally(() => loadingBytesRef.current.delete(name));
  };
  const [allLabelClasses, setAllLabelClasses] = useState<string[]>([]);
  const [activeDrawClass, setActiveDrawClass] = useState<string | null>(null);

  // Object Labels list pagination — long lists (e.g. a character-detection
  // image with 20+ boxes) got unwieldy as one long scroll.
  const [labelsPage, setLabelsPage] = useState(1);
  useEffect(() => { setLabelsPage(1); }, [selectedImageName]);

  // Keep the filmstrip's highlighted thumbnail in view when stepping through
  // images via the prev/next arrows (not just when clicking a thumbnail
  // directly) — otherwise the selection marker scrolls out of the visible
  // strip after a few next-clicks with no way to see where you are.
  useEffect(() => {
    if (!selectedImageName) return;
    const el = filmstripRef.current?.querySelector<HTMLElement>(
      `[data-filmstrip-name="${CSS.escape(selectedImageName)}"]`
    );
    el?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
  }, [selectedImageName]);

  // Fired whenever this tab's annotations for one image change on the
  // server (full save, single delete, single rename) — DatasetsTab listens
  // for this to invalidate its own cached overlay data for that image.
  // Necessary because ai-initiative/[key]/page.tsx keeps every tab mounted
  // (display:none, not unmounted) to preserve in-progress state across tab
  // switches, so DatasetsTab has no other way to learn its already-fetched
  // annotations went stale while it was hidden.
  const DATASET_ANNOTATIONS_CHANGED_EVENT = "datasetImageAnnotationsChanged";
  const notifyAnnotationsChanged = (imageId?: string) => {
    if (!imageId) return;
    window.dispatchEvent(new CustomEvent(DATASET_ANNOTATIONS_CHANGED_EVENT, { detail: { imageId } }));
  };

  // ===== Server-side annotation persistence (AI Service API) =====
  // This project's Label (class/tag) list — fetched once and cached; used to
  // resolve a locally-typed class name (e.g. "person") to the real label_id
  // the API requires, creating a new project Label on the fly the first time
  // a never-seen-before name is saved.
  const [projectLabels, setProjectLabels] = useState<ApiLabel[]>([]);
  const projectLabelsRef = useRef<ApiLabel[]>([]);
  useEffect(() => { projectLabelsRef.current = projectLabels; }, [projectLabels]);

  useEffect(() => {
    aiFetch(`/projects/${projectKey}/labels`)
      .then((res) => res.json())
      .then((body) => setProjectLabels(Array.isArray(body?.data) ? body.data : []))
      .catch(() => {});
  }, [projectKey]);

  const [modelVersions, setModelVersions] = useState<ModelVersionOption[]>([]);
  const [selectedModelVersionId, setSelectedModelVersionId] = useState("");
  const [autoLabelRunning, setAutoLabelRunning] = useState(false);
  const [autoLabelProgress, setAutoLabelProgress] = useState(0);
  const autoLabelCleanupRef = useRef<(() => void) | null>(null);
  const autoLabelAnnotationsRef = useRef<Record<string, ApiAnnotation[]>>({});
  const appliedAutoLabelImagesRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    aiFetch(`/projects/${projectKey}/models`)
      .then((res) => res.json())
      .then((body) => setModelVersions(Array.isArray(body?.data) ? body.data : []))
      .catch(() => setModelVersions([]));
    return () => autoLabelCleanupRef.current?.();
  }, [projectKey]);

  const resolveLabelId = useCallback(async (name: string): Promise<string | null> => {
    const trimmed = name.trim();
    if (!trimmed) return null;
    const existing = projectLabelsRef.current.find((l) => l.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) return existing.id;
    try {
      const res = await aiFetch(`/projects/${projectKey}/labels`, {
        method: "POST",
        body: { name: trimmed },
      });
      const body = await res.json();
      if (!res.ok || !body?.data) return null;
      const created: ApiLabel = body.data;
      setProjectLabels((prev) => [...prev, created]);
      projectLabelsRef.current = [...projectLabelsRef.current, created];
      return created.id;
    } catch {
      return null;
    }
  }, [projectKey]);

  const [savingAnnotations, setSavingAnnotations] = useState(false);
  const loadedAnnotationsRef = useRef<Set<string>>(new Set()); // imageIds already hydrated this session

  // Pull in this image's saved annotations the first time it's opened —
  // guarded by loadedAnnotationsRef so re-visiting an image within the same
  // session doesn't clobber in-progress local edits with a re-fetch.
  useEffect(() => {
    if (!selectedImageName) return;
    const entry = imageFiles[selectedImageName];
    if (!entry?.imageId) return;
    if (!batchImageObject) return;
    if (loadedAnnotationsRef.current.has(entry.imageId)) return;
    loadedAnnotationsRef.current.add(entry.imageId);
    const imageId = entry.imageId;
    const targetName = selectedImageName;
    aiFetch(`/images/${imageId}/annotations`)
      .then((res) => res.json())
      .then((body) => {
        const rows: ApiAnnotation[] = Array.isArray(body?.data) ? body.data : [];
        if (rows.length === 0) return;
        setImageFiles((prev) => {
          const img = prev[targetName];
          if (!img || img.labels.length > 0) return prev; // already has local (possibly unsaved) labels — don't overwrite
          return {
            ...prev,
            [targetName]: {
              ...img,
              labels: rows.map((a) =>
                annotationToLabel(a, batchImageObject.naturalWidth, batchImageObject.naturalHeight)
              ),
            },
          };
        });
      })
      .catch(() => {});
  }, [selectedImageName, imageFiles, batchImageObject]);

  const handleSaveAnnotations = async () => {
    if (!selectedImageName) return;
    const entry = imageFiles[selectedImageName];
    if (!entry?.imageId) {
      showSnackbar("This image isn't linked to a dataset — nothing to save to.", "warning");
      return;
    }
    if (!batchImageObject?.naturalWidth || !batchImageObject?.naturalHeight) {
      showSnackbar("Image is still loading. Try saving again in a moment.", "warning");
      return;
    }
    // A box drawn without an active class selected falls back to this
    // placeholder name (see stopDrawing/finishPolygon) — saving it as-is
    // would silently create/reuse a literal "New Object" label on the
    // server, which looks like "my save didn't work" when what actually
    // happened is the box saved fine under a class the user never meant to
    // pick. Block and ask instead of guessing which real class was intended.
    const unassigned = entry.labels.filter((l) => l.name === "New Object");
    if (unassigned.length > 0) {
      showSnackbar(
        `${unassigned.length} box(es) don't have a class assigned — select a class in OBJECT LABELS before saving.`,
        "warning"
      );
      return;
    }
    setSavingAnnotations(true);
    try {
      const localLabels: Label[] = [];
      const inputs = [];
      for (const label of entry.labels) {
        const labelId = await resolveLabelId(label.name);
        if (!labelId) {
          // best-effort — skip a box whose class couldn't be resolved/created,
          // but log it so a silent partial-save is at least diagnosable.
          console.error(`resolveLabelId failed for class "${label.name}" — this box was not saved.`);
          continue;
        }
        localLabels.push(label);
        inputs.push(
          labelToAnnotationInput(
            label,
            labelId,
            batchImageObject.naturalWidth,
            batchImageObject.naturalHeight
          )
        );
      }
      const res = await aiFetch(`/images/${entry.imageId}/annotations`, {
        method: "PUT",
        body: { annotations: inputs },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to save annotations");
      if (inputs.length < entry.labels.length) {
        showSnackbar(`Saved ${inputs.length} of ${entry.labels.length} box(es) — some classes failed to resolve, check console.`, "warning");
      }
      const saved: ApiAnnotation[] = Array.isArray(body?.data) ? body.data : [];
      // Keep the LOCAL geometry (x/y/width/height or points) rather than
      // trusting whatever the save response echoes back — only pull id/name
      // from the server side. Sidesteps any mismatch between what the
      // server round-trips and what's actually drawn on screen (this is
      // exactly what was making boxes vanish after Save: the response was
      // used wholesale, and a box with no usable bbox back from the server
      // renders as an invisible zero-size rect with its label text pushed
      // off-canvas). Relies on the API returning annotations in the same
      // order they were sent, which holds for a full-replace PUT of the
      // exact list we just gave it.
      setImageFiles((prev) => {
        const mergedLabels: Label[] = saved.map((a, i) => {
          const local = localLabels[i];
          if (!local) {
            return annotationToLabel(
              a,
              batchImageObject.naturalWidth,
              batchImageObject.naturalHeight
            );
          }
          return { ...local, id: a.id, serverId: a.id, name: a.label_name || local.name } as Label;
        });
        return { ...prev, [selectedImageName]: { ...prev[selectedImageName], labels: mergedLabels } };
      });
      notifyAnnotationsChanged(entry.imageId);
      showSnackbar(`Saved ${saved.length} annotation(s)`, "success");
    } catch (error: any) {
      console.error("Save annotations error:", error);
      showSnackbar(error?.message || "Failed to save annotations", "error");
    } finally {
      setSavingAnnotations(false);
    }
  };

  // Update class list
  useEffect(() => {
    const classes = new Set<string>();
    Object.values(imageFiles).forEach((img) => {
      img.labels.forEach((l) => classes.add(l.name));
    });
    setAllLabelClasses(Array.from(classes));
  }, [imageFiles]);

  // Load image when selection changes — lazily fetches the actual bytes the
  // first time an image is opened (handleSelectDataset below only fetches
  // metadata up front, precisely so this can stay lazy for huge datasets).
  useEffect(() => {
    if (!selectedImageName) return;
    const entry = imageFiles[selectedImageName];
    if (!entry) return;

    if (!entry.preview) {
      loadImageBytesRef.current(selectedImageName);
      return;
    }

    const img = new Image();
    img.src = entry.preview;
    img.onload = () => setBatchImageObject(img);
  }, [selectedImageName, imageFiles]);

  // ===== DATASET PICKER (replaces local file upload — images now come from
  // this project's own Datasets tab instead of the user's disk) =====
  // Prediction annotations stay normalized until their image is opened.
  // Convert only the current image so Auto-label remains cheap on large datasets.
  useEffect(() => {
    if (!selectedImageName || !batchImageObject) return;
    const imageId = imageFiles[selectedImageName]?.imageId;
    if (!imageId || appliedAutoLabelImagesRef.current.has(imageId)) return;
    const suggestions = autoLabelAnnotationsRef.current[imageId];
    if (!suggestions) return;
    appliedAutoLabelImagesRef.current.add(imageId);
    setImageFiles((prev) => {
      const image = prev[selectedImageName];
      if (!image) return prev;
      const existingIds = new Set(image.labels.map((label) => label.serverId || label.id));
      const additions = suggestions
        .filter((annotation) => !existingIds.has(annotation.id))
        .map((annotation) =>
          annotationToLabel(annotation, batchImageObject.naturalWidth, batchImageObject.naturalHeight)
        );
      if (additions.length === 0) return prev;
      return {
        ...prev,
        [selectedImageName]: { ...image, labels: [...image.labels, ...additions] },
      };
    });
  }, [selectedImageName, imageFiles, batchImageObject]);

  const [datasetPickerOpen, setDatasetPickerOpen] = useState(false);
  const [datasets, setDatasets] = useState<{ id: string; name: string; description?: string; image_count: number }[]>([]);
  const [datasetsLoading, setDatasetsLoading] = useState(false);
  const [datasetImportLoading, setDatasetImportLoading] = useState(false);
  const [selectedDatasetId, setSelectedDatasetId] = useState<string | null>(null);
  const [selectedDatasetName, setSelectedDatasetName] = useState<string | null>(null);

  // Filmstrip thumbnails lazily fetch their bytes only once actually
  // scrolled into view (rootMargin gives a head start before they're fully
  // visible) — with a dataset in the thousands of images, rendering every
  // thumbnail's <img> eagerly would mean firing that many parallel byte
  // fetches at once. Re-subscribes only when a NEW dataset is selected
  // (selectedDatasetName), not on every individual thumbnail load.
  useEffect(() => {
    const container = filmstripRef.current;
    if (!container) return;
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const name = (entry.target as HTMLElement).dataset.filmstripName;
          if (name) loadImageBytesRef.current(name);
        });
      },
      { root: container, rootMargin: "300px", threshold: 0.01 }
    );
    container.querySelectorAll<HTMLElement>("[data-filmstrip-name]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [selectedDatasetName]);

  useEffect(() => {
    if (!datasetPickerOpen) return;
    setDatasetsLoading(true);
    aiFetch(`/projects/${projectKey}/datasets`)
      .then((res) => res.json())
      .then((body) => setDatasets(Array.isArray(body?.data) ? body.data : []))
      .catch(() => setDatasets([]))
      .finally(() => setDatasetsLoading(false));
  }, [datasetPickerOpen, projectKey]);

  const handleSelectDataset = async (
    dataset: { id: string; name: string },
    preferredImage?: { id: string; filename?: string }
  ) => {
    setDatasetPickerOpen(false);
    setDatasetImportLoading(true);
    try {
      // Metadata only (id/filename) — page through the WHOLE dataset even if
      // it has thousands of images. No image bytes are fetched here at all;
      // each image's actual pixels are loaded lazily (see the "Load image
      // when selection changes" effect above) only once it's actually
      // opened, so selecting a huge dataset stays instant instead of firing
      // hundreds/thousands of parallel byte-fetch requests up front.
      const PAGE_SIZE = 100;
      let offset = 0;
      const allRows: { id: string; filename?: string }[] = [];
      for (;;) {
        const res = await aiFetch(`/projects/${projectKey}/datasets/${dataset.id}/images?limit=${PAGE_SIZE}&offset=${offset}`);
        const body = await res.json();
        if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to load images");
        const rows: { id: string; filename?: string }[] = body.data || [];
        allRows.push(...rows);
        if (rows.length < PAGE_SIZE) break;
        offset += PAGE_SIZE;
      }

      const newImageData: Record<string, ImageFileData> = { ...imageFiles };
      let firstAdded: string | null = null;
      for (const img of allRows) {
        const filename = img.filename || `${img.id}.jpg`;
        if (newImageData[filename]) continue;
        newImageData[filename] = { labels: [], imageId: img.id };
        if (!firstAdded) firstAdded = filename;
      }

      setImageFiles(newImageData);
      setSelectedDatasetId(dataset.id);
      const preferredName = preferredImage
        ? allRows.find((img) => img.id === preferredImage.id)?.filename ||
          preferredImage.filename ||
          `${preferredImage.id}.jpg`
        : null;
      if (preferredName && newImageData[preferredName]) {
        setSelectedImageName(preferredName);
      } else if (!selectedImageName && firstAdded) {
        setSelectedImageName(firstAdded);
      }
      setSelectedDatasetName(dataset.name);
      showSnackbar(`Loaded ${allRows.length} image(s) from "${dataset.name}"`, "success");
    } catch (error: any) {
      showSnackbar(error?.message || "Failed to load dataset images", "error");
    } finally {
      setDatasetImportLoading(false);
    }
  };

  useEffect(() => {
    if (!openTarget) return;
    handleSelectDataset(
      { id: openTarget.datasetId, name: openTarget.datasetName },
      { id: openTarget.imageId, filename: openTarget.filename }
    );
    // requestId intentionally represents one explicit card click.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openTarget?.requestId]);

  const loadAutoLabelResults = async (jobId: string) => {
    const res = await aiFetch(`/jobs/${jobId}/annotations`);
    const body = await res.json();
    if (!res.ok) throw new Error(body?.detail || "Failed to load auto-label results");
    const grouped: Record<string, ApiAnnotation[]> = (
      (Array.isArray(body?.data) ? body.data : []) as ApiAnnotation[]
    ).reduce(
      (result: Record<string, ApiAnnotation[]>, annotation: ApiAnnotation) => {
        if (annotation.image_id && annotation.source === "ai_assist") {
          (result[annotation.image_id] ||= []).push(annotation);
        }
        return result;
      },
      {}
    );
    autoLabelAnnotationsRef.current = grouped;
    appliedAutoLabelImagesRef.current.clear();
    setImageFiles((prev) => ({ ...prev }));
    const count = Object.values(grouped).reduce((sum, rows) => sum + rows.length, 0);
    showSnackbar(`Auto-label completed: ${count} suggestion(s)`, "success");
  };

  const handleAutoLabel = async () => {
    if (!selectedDatasetId || !selectedModelVersionId || autoLabelRunning) return;
    setAutoLabelRunning(true);
    setAutoLabelProgress(0);
    autoLabelCleanupRef.current?.();
    try {
      const res = await aiFetch(`/projects/${projectKey}/jobs`, {
        method: "POST",
        body: {
          job_type: "predict",
          model_version_id: selectedModelVersionId,
          dataset_id: selectedDatasetId,
          // This is the real auto-label feature — unlike the Model Testing
          // tab's "Test" button, detections here are meant to be written
          // into the dataset as real annotations.
          save_annotations: true,
        },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to start auto-label");
      const jobId = body?.data?.id;
      if (!jobId) throw new Error("Auto-label job did not return an id");
      autoLabelCleanupRef.current = subscribeToJobProgress(jobId, async (event) => {
        if (event.type === "progress") {
          setAutoLabelProgress(event.progress);
          return;
        }
        autoLabelCleanupRef.current?.();
        autoLabelCleanupRef.current = null;
        setAutoLabelRunning(false);
        if (event.type === "complete") {
          setAutoLabelProgress(100);
          try {
            await loadAutoLabelResults(jobId);
          } catch (error: any) {
            showSnackbar(error?.message || "Failed to load auto-label results", "error");
          }
        } else {
          showSnackbar(event.error || "Auto-label failed", "error");
        }
      });
    } catch (error: any) {
      setAutoLabelRunning(false);
      showSnackbar(error?.message || "Failed to start auto-label", "error");
    }
  };

  // ===== CANVAS HELPERS =====
  const getCanvasCoordinates = (e: React.MouseEvent) => {
    const canvas = interactionCanvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const clearInteractionCanvas = () => {
    const canvas = interactionCanvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
  };

  const scheduleInteractionRect = (rect: BboxLabel) => {
    currentRectRef.current = rect;
    if (drawFrameRef.current !== null) return;
    drawFrameRef.current = requestAnimationFrame(() => {
      drawFrameRef.current = null;
      const canvas = interactionCanvasRef.current;
      const ctx = canvas?.getContext("2d");
      const current = currentRectRef.current;
      if (!canvas || !ctx || !current) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setLineDash([8, 8]);
      ctx.strokeStyle = activeDrawClass ? getColorFromName(activeDrawClass) : "#fff";
      ctx.lineWidth = 2;
      ctx.strokeRect(current.x, current.y, current.width, current.height);
      ctx.setLineDash([]);
    });
  };

  const findLabelAtPoint = (point: Point): { label: Label; anchor: Point } | null => {
    if (!selectedImageName || !batchImageObject) return null;
    const labels = imageFiles[selectedImageName]?.labels || [];

    // Reverse order matches canvas stacking: the last-drawn annotation wins
    // when boxes overlap.
    for (let index = labels.length - 1; index >= 0; index -= 1) {
      const label = labels[index];
      if (label.type === "bbox") {
        const normalized =
          label.x >= 0 && label.x <= 1 &&
          label.y >= 0 && label.y <= 1 &&
          label.width >= 0 && label.width <= 1 &&
          label.height >= 0 && label.height <= 1;
        const width = normalized ? label.width * batchImageObject.width : label.width;
        const height = normalized ? label.height * batchImageObject.height : label.height;
        const x = normalized ? label.x * batchImageObject.width - width / 2 : label.x;
        const y = normalized ? label.y * batchImageObject.height - height / 2 : label.y;
        if (
          point.x >= x &&
          point.x <= x + width &&
          point.y >= y &&
          point.y <= y + height
        ) {
          return { label, anchor: { x, y } };
        }
        continue;
      }

      const points = label.points.every((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)
        ? label.points.map((p) => ({
            x: p.x * batchImageObject.width,
            y: p.y * batchImageObject.height,
          }))
        : label.points;
      if (points.length < 3) continue;

      let inside = false;
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i];
        const b = points[j];
        const intersects =
          a.y > point.y !== b.y > point.y &&
          point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y || Number.EPSILON) + a.x;
        if (intersects) inside = !inside;
      }
      if (inside) {
        const anchor = points.reduce(
          (result, p) => ({ x: Math.min(result.x, p.x), y: Math.min(result.y, p.y) }),
          { x: Number.POSITIVE_INFINITY, y: Number.POSITIVE_INFINITY }
        );
        return { label, anchor };
      }
    }

    return null;
  };

  // ===== DRAWING HANDLERS =====
  const handleCanvasClick = (e: React.MouseEvent) => {
    if (drawMode === "polygon") {
      const coords = getCanvasCoordinates(e);

      // Double-click หรือคลิกใกล้จุดแรก = ปิด Polygon
      if (polygonPoints.length > 2) {
        const firstPoint = polygonPoints[0];
        const distance = Math.sqrt(
          Math.pow(coords.x - firstPoint.x, 2) + Math.pow(coords.y - firstPoint.y, 2)
        );

        if (distance < 15 || e.detail === 2) {
          finishPolygon();
          return;
        }
      }

      setPolygonPoints([...polygonPoints, coords]);
    }
  };

  const finishPolygon = () => {
    if (polygonPoints.length < 3 || !selectedImageName) return;

    const newId = Date.now().toString();
    const finalName = activeDrawClass || "New Object";

    const newPolygon: PolygonLabel = {
      type: "polygon",
      id: newId,
      name: finalName,
      points: [...polygonPoints],
    };

    setImageFiles((prev) => ({
      ...prev,
      [selectedImageName]: {
        ...prev[selectedImageName],
        labels: [...prev[selectedImageName].labels, newPolygon],
      },
    }));

    setPolygonPoints([]);
    setEditingId(newId);
  };

  const stopDrawing = () => {
    const currentRect = currentRectRef.current;
    if (drawMode === "bbox" && currentRect && currentRect.width > 5 && currentRect.height > 5) {
      if (selectedImageName) {
        const newId = Date.now().toString();
        const finalName = activeDrawClass || "New Object";
        const newLabel: BboxLabel = { ...currentRect, id: newId, name: finalName };

        setImageFiles((prev) => ({
          ...prev,
          [selectedImageName]: {
            ...prev[selectedImageName],
            labels: [...prev[selectedImageName].labels, newLabel],
          },
        }));
        setEditingId(newId);
        setInlineLabelEdit({
          imageName: selectedImageName,
          labelId: newId,
          value: activeDrawClass || "",
          x: currentRect.x,
          y: currentRect.y,
        });
      }
    }
    isDrawingRef.current = false;
    currentRectRef.current = null;
    if (drawFrameRef.current !== null) {
      cancelAnimationFrame(drawFrameRef.current);
      drawFrameRef.current = null;
    }
    clearInteractionCanvas();
  };

  // ===== CANVAS RENDERING =====
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");

    if (!ctx || !batchImageObject) return;

    const currentLabels = selectedImageName ? imageFiles[selectedImageName]?.labels || [] : [];

    canvas!.width = batchImageObject.width;
    canvas!.height = batchImageObject.height;
    const interactionCanvas = interactionCanvasRef.current;
    if (interactionCanvas) {
      interactionCanvas.width = batchImageObject.width;
      interactionCanvas.height = batchImageObject.height;
    }

    ctx.clearRect(0, 0, canvas!.width, canvas!.height);
    ctx.drawImage(batchImageObject, 0, 0);

    // Draw existing labels
    currentLabels.forEach((label) => {
      const strokeColor = getColorFromName(label.name);
      const fillColor = strokeColor.replace("hsl", "hsla").replace(")", ", 0.2)");

      if (label.type === "bbox") {
        // Defensive: annotations loaded from the server (see get-annotations
        // handling above) come back as normalized 0-1 fractions instead of
        // absolute pixels — confirmed visually (boxes now show up roughly
        // where they should, instead of collapsing to an invisible sliver).
        // On top of that, x/y appear to be the box's CENTER point (YOLO
        // convention — x_center, y_center, w, h, all normalized — extremely
        // common for exactly this kind of character/OCR dataset), not its
        // top-left corner, hence the extra `- bw/2` / `- bh/2` below.
        // TEMP — remove this whole normalized/center guess once confirmed
        // via the [get-annotations] console log what the server actually sends.
        const looksNormalized = label.x <= 1.5 && label.y <= 1.5 && label.width <= 1.5 && label.height <= 1.5
          && batchImageObject.width > 10 && batchImageObject.height > 10;
        const bw = looksNormalized ? label.width * batchImageObject.width : label.width;
        const bh = looksNormalized ? label.height * batchImageObject.height : label.height;
        const bx = looksNormalized ? (label.x * batchImageObject.width) - bw / 2 : label.x;
        const by = looksNormalized ? (label.y * batchImageObject.height) - bh / 2 : label.y;

        ctx.fillStyle = fillColor;
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 4;
        ctx.strokeRect(bx, by, bw, bh);

        // Label text — clamped so it can never land above the canvas (y<0),
        // which is exactly what made a loaded box's name invisible even
        // when the box itself had a plausible position.
        ctx.fillStyle = strokeColor;
        const fontSize = Math.max(16, batchImageObject.width * 0.018);
        ctx.font = `bold ${fontSize}px sans-serif`;
        const txtWidth = ctx.measureText(label.name).width;
        const textY = Math.max(fontSize + 10, by);
        ctx.fillRect(bx, textY - fontSize - 10, txtWidth + 20, fontSize + 10);
        ctx.fillStyle = "#fff";
        ctx.fillText(label.name, bx + 10, textY - 10);
      } else {
        // Polygon
        if (label.points.length > 0) {
          const looksNormalized = label.points.every((p) => p.x <= 1.5 && p.y <= 1.5)
            && batchImageObject.width > 10 && batchImageObject.height > 10;
          const pts = looksNormalized
            ? label.points.map((p) => ({ x: p.x * batchImageObject.width, y: p.y * batchImageObject.height }))
            : label.points;

          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          pts.forEach((p) => ctx.lineTo(p.x, p.y));
          ctx.closePath();

          ctx.fillStyle = fillColor;
          ctx.fill();
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = 3;
          ctx.stroke();

          // Label text
          const centerX = pts.reduce((sum, p) => sum + p.x, 0) / pts.length;
          const centerY = Math.max(pts.reduce((sum, p) => sum + p.y, 0) / pts.length, 30);

          ctx.fillStyle = strokeColor;
          const fontSize = Math.max(16, batchImageObject.width * 0.018);
          ctx.font = `bold ${fontSize}px sans-serif`;
          const txtWidth = ctx.measureText(label.name).width;
          ctx.fillRect(centerX - txtWidth / 2 - 10, centerY - fontSize - 5, txtWidth + 20, fontSize + 10);
          ctx.fillStyle = "#fff";
          ctx.fillText(label.name, centerX - txtWidth / 2, centerY - 5);
        }
      }
    });

    // Draw polygon in progress
    if (polygonPoints.length > 0 && drawMode === "polygon") {
      const tempColor = activeDrawClass ? getColorFromName(activeDrawClass) : greenPrimary;

      // Draw lines
      ctx.beginPath();
      ctx.moveTo(polygonPoints[0].x, polygonPoints[0].y);
      polygonPoints.forEach((p) => ctx.lineTo(p.x, p.y));
      ctx.strokeStyle = tempColor;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 8]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw points
      polygonPoints.forEach((p, i) => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fillStyle = i === 0 ? "#ff0000" : tempColor;
        ctx.fill();
      });
    }
  }, [
    batchImageObject,
    imageFiles,
    selectedImageName,
    polygonPoints,
    activeDrawClass,
    drawMode,
  ]);

  // ===== LABEL MANAGEMENT =====
  const updateLabelName = (imgName: string, labelId: string, newName: string) => {
    const target = imageFiles[imgName]?.labels.find((l) => l.id === labelId);

    setImageFiles((prev) => {
      const currentImage = prev[imgName];
      if (!currentImage) return prev;

      return {
        ...prev,
        [imgName]: {
          ...currentImage,
          labels: currentImage.labels.map((label) =>
            label.id === labelId ? { ...label, name: newName } : label
          ),
        },
      };
    });

    // Already-saved box — push the rename to the server right away instead
    // of waiting for the next full Save.
    if (target?.serverId) {
      const imageId = imageFiles[imgName]?.imageId;
      (async () => {
        const newLabelId = await resolveLabelId(newName);
        if (!newLabelId) return;
        try {
          await aiFetch(`/annotations/${target.serverId}`, {
            method: "PATCH",
            body: { label_id: newLabelId },
          });
          notifyAnnotationsChanged(imageId);
        } catch {
          showSnackbar("Failed to sync rename to server", "warning");
        }
      })();
    }
  };

  const commitInlineLabelEdit = (overrideValue?: string) => {
    if (!inlineLabelEdit) return;
    const name = (overrideValue ?? inlineLabelEdit.value).trim();
    if (name) {
      updateLabelName(inlineLabelEdit.imageName, inlineLabelEdit.labelId, name);
      setActiveDrawClass(name);
    }
    setInlineLabelEdit(null);
  };

  const deleteLabel = (imgName: string, labelId: string) => {
    const target = imageFiles[imgName]?.labels.find((l) => l.id === labelId);
    const imageId = imageFiles[imgName]?.imageId;

    setImageFiles((prev) => ({
      ...prev,
      [imgName]: {
        ...prev[imgName],
        labels: prev[imgName].labels.filter((l) => l.id !== labelId),
      },
    }));

    // Already-saved box — delete it from the server right away too.
    if (target?.serverId) {
      aiFetch(`/annotations/${target.serverId}`, { method: "DELETE" })
        .then(() => notifyAnnotationsChanged(imageId))
        .catch(() => {
          showSnackbar("Failed to delete annotation on server", "warning");
        });
    }
  };

  // Auto-saves whatever image is currently open (if it's linked to a
  // dataset and has any local boxes) before switching to another one — a
  // box drawn on image 1 used to be silently left behind if you moved to
  // image 2 and hit Save there instead, since Save only ever persisted the
  // currently-open image. Routing every navigation path (prev/next arrows,
  // filmstrip clicks) through this makes every image save on its way out
  // instead of relying on the user to remember to click Save on each one.
  const goToImage = async (name: string) => {
    if (selectedImageName && selectedImageName !== name) {
      const entry = imageFiles[selectedImageName];
      if (entry?.imageId && entry.labels.length > 0) {
        await handleSaveAnnotations();
      }
    }
    setSelectedImageName(name);
    setPolygonPoints([]); // Clear polygon points when switching images
    setInlineLabelEdit(null);
    currentRectRef.current = null;
    clearInteractionCanvas();
  };

  const navigateImage = async (direction: "prev" | "next") => {
    const imageNames = Object.keys(imageFiles);
    const currentIndex = imageNames.findIndex((name) => name === selectedImageName);

    if (currentIndex === -1) return;

    let newIndex: number;
    if (direction === "prev") {
      newIndex = currentIndex > 0 ? currentIndex - 1 : imageNames.length - 1;
    } else {
      newIndex = currentIndex < imageNames.length - 1 ? currentIndex + 1 : 0;
    }

    await goToImage(imageNames[newIndex]);
  };

  // ===== STATS =====
  const getTotalLabels = () => {
    return Object.values(imageFiles).reduce((sum, img) => sum + img.labels.length, 0);
  };

  const getLabeledImagesCount = () => {
    return Object.values(imageFiles).filter((img) => img.labels.length > 0).length;
  };

  const currentLabelCount = selectedImageName ? imageFiles[selectedImageName]?.labels.length ?? 0 : 0;
  const labelsPageCount = Math.max(1, Math.ceil(currentLabelCount / LABELS_PER_PAGE));

  return (
    <Box sx={{ bgcolor: "background.default" }}>
      <Dialog
        open={datasetPickerOpen}
        onClose={() => setDatasetPickerOpen(false)}
        maxWidth="sm"
        fullWidth
        PaperProps={{ sx: { borderRadius: "12px", border: "1px solid", borderColor: "divider", backgroundImage: "none" } }}
      >
        <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3 }}>
          <Typography component="div" variant="h6" fontWeight={800} sx={{ fontSize: "1.15rem" }}>
            Select Dataset
          </Typography>
          <Typography component="div" variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            Pick a dataset from this project to load its images for labeling.
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ px: 1.5, pb: 1 }}>
          {datasetsLoading ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
              <CircularProgress size={24} />
            </Box>
          ) : datasets.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ px: 1.5, py: 2 }}>
              No datasets yet — create one in the Datasets tab first.
            </Typography>
          ) : (
            <List sx={{ py: 0, display: "flex", flexDirection: "column", gap: 1 }}>
              {datasets.map((d) => (
                <ListItemButton
                  key={d.id}
                  onClick={() => handleSelectDataset(d)}
                  sx={{
                    alignItems: "flex-start",
                    borderRadius: "8px",
                    py: 1,
                    border: "1px solid",
                    borderColor: "divider",
                    "&:hover": { borderColor: "#0073EA" },
                  }}
                >
                  <ListItemIcon sx={{ minWidth: 34, mt: 0.25 }}>
                    <FolderIcon fontSize="small" sx={{ color: "#0073EA" }} />
                  </ListItemIcon>
                  <ListItemText
                    primary={d.name}
                    secondary={`${d.description?.trim() || "No description"} · ${d.image_count} image${d.image_count === 1 ? "" : "s"}`}
                    primaryTypographyProps={{ sx: { fontWeight: 600, fontSize: "0.85rem" } }}
                    secondaryTypographyProps={{
                      sx: {
                        fontSize: "0.74rem",
                        whiteSpace: "normal",
                        display: "-webkit-box",
                        WebkitLineClamp: 1,
                        WebkitBoxOrient: "vertical",
                        overflow: "hidden",
                      },
                    }}
                  />
                </ListItemButton>
              ))}
            </List>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, pt: 1, gap: 0 }}>
          <Button onClick={() => setDatasetPickerOpen(false)} color="error" size="small" sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 600 }}>
            Cancel
          </Button>
        </DialogActions>
      </Dialog>
{/*       <Box sx={{ mb: 4 }}>
        <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 1 }}>

          <Box>
            <Typography variant="h5" sx={{ fontWeight: 700 }}>
              Label images
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
              Draw bounding boxes or polygons and assign labels to objects
            </Typography>
          </Box>
        </Stack>
      </Box> */}
{/*       <Paper
        elevation={0}
        sx={{
          p: 2,
          mb: 4,
          borderRadius: 2,
          bgcolor: alpha(theme.palette.info.main, 0.05),
          border: `1px solid ${alpha(theme.palette.info.main, 0.25)}`,
        }}
      >
        <Stack direction="row" spacing={1.5} alignItems="flex-start">
          <Box
            sx={{
              width: 20,
              height: 20,
              minWidth: 20,
              borderRadius: "50%",
              bgcolor: "info.main",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              mt: 0.2,
            }}
          >
            <Typography sx={{ fontSize: "0.65rem", fontWeight: 900, color: "#fff", lineHeight: 1 }}>
              !
            </Typography>
          </Box>
          <Box>
            <Typography
              variant="caption"
              sx={{
                fontWeight: 700,
                display: "block",
                mb: 0.75,
                letterSpacing: "0.04em",
                textTransform: "uppercase",
              }}
            >
              Labeling Guidelines
            </Typography>
            <Typography
              variant="caption"
              sx={{ color: "text.secondary", lineHeight: 1.75, display: "block" }}
            >
              Accurate labeling is the{" "}
              <Box component="span" sx={{ color: "info.main", fontWeight: 700 }}>
                foundation of every well-performing model.
              </Box>{" "}
              Bounding boxes must tightly enclose the target object — avoid loose,
              overlapping, or missing annotations, as these directly degrade model
              accuracy during training.
            </Typography>
            <Divider sx={{ my: 1, borderColor: alpha(theme.palette.info.main, 0.15) }} />
            <Typography
              variant="caption"
              sx={{ color: "text.secondary", lineHeight: 1.75, display: "block" }}
            >
              Each class name must be consistent and clearly defined before labeling
              begins. Mislabeled or inconsistently named classes cannot be corrected
              after training without relabeling the entire dataset. The DX-FA team
              recommends a peer review of labeled data before proceeding to the
              training stage.
            </Typography>
          </Box>
        </Stack>
      </Paper> */}
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "1fr 400px",
          gap: 2,
          height: "80vh",
        }}
      >
        {/* Center Panel: Canvas */}
        <Paper
          variant="outlined"
          sx={{
            display: "flex",
            flexDirection: "column",
            overflow: "auto",
            height: "100%",
          }}
        >
          {/* Drawing Mode Toggle */}
          <Box sx={{ p: 1.5 }}>
            <Stack direction="row" spacing={2} alignItems="center" justifyContent="space-between">
              {/* Left: Drawing Mode */}
              <Stack direction="row" spacing={2} alignItems="center">
                <ToggleButtonGroup
                  value={drawMode}
                  exclusive
                  onChange={(_, val) => {
                    if (val) {
                      setDrawMode(val);
                      setPolygonPoints([]);
                      setInlineLabelEdit(null);
                      currentRectRef.current = null;
                      isDrawingRef.current = false;
                      clearInteractionCanvas();
                    }
                  }}
                  size="small"
                  sx={{
                    "& .MuiToggleButton-root": {
                      px: 2,
                      py: 0.5,
                      border: "1px solid",
                      borderColor: "divider",
                      "&.Mui-selected": {
                        bgcolor: "primary.main",
                        color: "#fff",
                        "&:hover": {
                          bgcolor: "primary.dark",
                        },
                      },
                    },
                  }}
                >
                <ToggleButton value="bbox">
                  <Typography
                    variant="caption"
                    ml={0.5}
                    fontWeight="bold"
                    color="text.primary"
                  >
                    Bbox
                  </Typography>
                </ToggleButton>
                <ToggleButton value="polygon">
                  <Typography
                    variant="caption"
                    ml={0.5}
                    fontWeight="bold"
                    color="text.primary"
                  >
                    Polygon
                  </Typography>
                </ToggleButton>
                </ToggleButtonGroup>
                {/* Polygon Controls */}
                {drawMode === "polygon" && polygonPoints.length > 0 && (
                  <Stack direction="row" spacing={1} sx={{ ml: 2 }}>
                    <Button
                      size="small"
                      variant="outlined"
                      color="error"
                      startIcon={<Undo size={14} />}
                      onClick={() => setPolygonPoints([])}
                      sx={{ minWidth: 100 }}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="small"
                      variant="contained"
                      color="success"
                      startIcon={<Check size={14} />}
                      onClick={finishPolygon}
                      disabled={polygonPoints.length < 3}
                      sx={{ minWidth: 100 }}
                    >
                      Finish
                    </Button>
                  </Stack>
                )}
              </Stack>

              {/* Right: Upload & Export Buttons */}
              <Stack direction="row" spacing={1}>
                <Autocomplete
                  size="small"
                  options={modelVersions}
                  value={modelVersions.find((model) => model.id === selectedModelVersionId) || null}
                  onChange={(_, model) => setSelectedModelVersionId(model?.id || "")}
                  getOptionLabel={(model) => model.name || `v${model.version_num}`}
                  isOptionEqualToValue={(a, b) => a.id === b.id}
                  disabled={autoLabelRunning}
                  sx={{ width: 190 }}
                  renderInput={(params) => <TextField {...params} label="Auto-label model" />}
                />
                <Button
                  size="small"
                  variant="outlined"
                  onClick={handleAutoLabel}
                  disabled={!selectedDatasetId || !selectedModelVersionId || autoLabelRunning}
                  startIcon={autoLabelRunning ? <CircularProgress size={14} /> : null}
                >
                  {autoLabelRunning ? `Auto-label ${autoLabelProgress}%` : "Auto-label"}
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  startIcon={datasetImportLoading ? <CircularProgress size={14} color="inherit" /> : <FolderOpen size={14} />}
                  onClick={() => setDatasetPickerOpen(true)}
                  disabled={datasetImportLoading}
                >
                  {datasetImportLoading ? "Loading…" : selectedDatasetName || "Select Dataset"}
                </Button>
              </Stack>
            </Stack>
          </Box>

          {/* Canvas Area */}
          <Box sx={{ flex: 1, display: "flex", justifyContent: "center", alignItems: "center", p: 2, position: "relative" }}>
            {!selectedImageName ? (
              <Typography color="text.disabled">Select image to start labeling</Typography>
            ) : (
              <>
                {/* Navigation Arrows */}
                <IconButton
                  onClick={() => navigateImage("prev")}
                  sx={{
                    position: "absolute",
                    left: 16,
                    top: "50%",
                    transform: "translateY(-50%)",
                    bgcolor: "rgba(0,0,0,0.6)",
                    color: "#fff",
                    "&:hover": {
                      bgcolor: "rgba(0,0,0,0.8)",
                    },
                    zIndex: 10,
                    width: 48,
                    height: 48,
                  }}
                >
                  <Box component="svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                    <path d="M15 18l-6-6 6-6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                  </Box>
                </IconButton>

                <IconButton
                  onClick={() => navigateImage("next")}
                  sx={{
                    position: "absolute",
                    right: 16,
                    top: "50%",
                    transform: "translateY(-50%)",
                    bgcolor: "rgba(0,0,0,0.6)",
                    color: "#fff",
                    "&:hover": {
                      bgcolor: "rgba(0,0,0,0.8)",
                    },
                    zIndex: 10,
                    width: 48,
                    height: 48,
                  }}
                >
                  <Box component="svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                    <path d="M9 18l6-6-6-6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                  </Box>
                </IconButton>

                {/* Image Counter */}
                <Box
                  sx={{
                    position: "absolute",
                    top: 16,
                    left: "50%",
                    transform: "translateX(-50%)",
                    bgcolor: "rgba(0,0,0,0.7)",
                    color: "#fff",
                    px: 2,
                    py: 0.5,
                    borderRadius: 1,
                    fontSize: "0.875rem",
                    fontWeight: "bold",
                    zIndex: 10,
                  }}
                >
                  {Object.keys(imageFiles).findIndex((n) => n === selectedImageName) + 1} / {Object.keys(imageFiles).length}
                </Box>

                <Box sx={{ position: "relative", display: "inline-block", maxWidth: "100%", lineHeight: 0 }}>
                  <canvas
                    ref={canvasRef}
                    style={{ display: "block", maxWidth: "100%" }}
                  />
                  <canvas
                    ref={interactionCanvasRef}
                    onClick={handleCanvasClick}
                    onMouseDown={(e) => {
                      if (drawMode !== "bbox") return;
                      const point = getCanvasCoordinates(e);
                      const hit = findLabelAtPoint(point);
                      if (hit && selectedImageName) {
                        isDrawingRef.current = false;
                        currentRectRef.current = null;
                        clearInteractionCanvas();
                        setInlineLabelEdit({
                          imageName: selectedImageName,
                          labelId: hit.label.id,
                          value: hit.label.name,
                          x: hit.anchor.x,
                          y: hit.anchor.y,
                        });
                        return;
                      }
                      setInlineLabelEdit(null);
                      isDrawingRef.current = true;
                      startPosRef.current = point;
                    }}
                    onMouseMove={(e) => {
                      if (!isDrawingRef.current || drawMode !== "bbox") return;
                      const coords = getCanvasCoordinates(e);
                      const start = startPosRef.current;
                      scheduleInteractionRect({
                        type: "bbox",
                        id: "temp",
                        name: activeDrawClass || "New Object",
                        x: Math.min(coords.x, start.x),
                        y: Math.min(coords.y, start.y),
                        width: Math.abs(coords.x - start.x),
                        height: Math.abs(coords.y - start.y),
                      });
                    }}
                    onMouseUp={stopDrawing}
                    onMouseLeave={() => {
                      if (isDrawingRef.current) stopDrawing();
                    }}
                    style={{
                      position: "absolute",
                      inset: 0,
                      width: "100%",
                      height: "100%",
                      cursor: drawMode === "polygon" ? "pointer" : "crosshair",
                    }}
                  />
                  {batchImageObject && (imageFiles[selectedImageName]?.labels || []).map((label) => {
                    if (label.type !== "bbox") return null;
                    const normalized =
                      label.x >= 0 && label.x <= 1 &&
                      label.y >= 0 && label.y <= 1 &&
                      label.width >= 0 && label.width <= 1 &&
                      label.height >= 0 && label.height <= 1;
                    const width = normalized ? label.width * batchImageObject.width : label.width;
                    const x = normalized
                      ? label.x * batchImageObject.width - width / 2
                      : label.x;
                    const y = normalized
                      ? label.y * batchImageObject.height - (label.height * batchImageObject.height) / 2
                      : label.y;

                    return (
                      <IconButton
                        key={`canvas-delete-${label.id}`}
                        size="small"
                        aria-label={`Delete ${label.name}`}
                        title={`Delete ${label.name}`}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                        }}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          deleteLabel(selectedImageName, label.id);
                          setInlineLabelEdit((current) =>
                            current?.labelId === label.id ? null : current
                          );
                        }}
                        sx={{
                          position: "absolute",
                          zIndex: 2,
                          left: `${Math.max(0, Math.min(100, ((x + width) / batchImageObject.width) * 100))}%`,
                          top: `${Math.max(0, Math.min(100, (y / batchImageObject.height) * 100))}%`,
                          transform: "translate(-100%, -100%)",
                          width: 18,
                          height: 18,
                          minWidth: 18,
                          p: 0,
                          color: "#fff",
                          bgcolor: "rgba(220, 38, 38, 0.92)",
                          border: "1px solid rgba(255,255,255,0.9)",
                          "&:hover": {
                            bgcolor: "#b91c1c",
                            transform: "translate(-100%, -100%) scale(1.12)",
                          },
                        }}
                      >
                        <Trash2 size={11} strokeWidth={2.5} />
                      </IconButton>
                    );
                  })}
                  {inlineLabelEdit && batchImageObject && selectedImageName === inlineLabelEdit.imageName && (
                    <CanvasLabelEditor
                      initialValue={inlineLabelEdit.value}
                      options={Array.from(
                        new Set([
                          ...projectLabels.map((label) => label.name),
                          ...allLabelClasses,
                        ])
                      ).sort((a, b) => a.localeCompare(b))}
                      xPercent={Math.max(0, Math.min(100, (inlineLabelEdit.x / batchImageObject.width) * 100))}
                      yPercent={Math.max(0, Math.min(100, (inlineLabelEdit.y / batchImageObject.height) * 100))}
                      placeAbove={inlineLabelEdit.y > 48}
                      onCommit={commitInlineLabelEdit}
                      onCancel={() => setInlineLabelEdit(null)}
                      onDelete={() => {
                        deleteLabel(inlineLabelEdit.imageName, inlineLabelEdit.labelId);
                        setInlineLabelEdit(null);
                      }}
                    />
                  )}
                </Box>

                {/* Filmstrip — single scrollable row of every loaded image,
                    current one highlighted in blue, click to jump straight
                    to it instead of stepping one-by-one with the arrows.
                    Same arrow-scroll pattern as AddMediaDialog's "Ready to
                    add" strip — hidden native scrollbar, chevrons scroll it. */}
                <Box
                  sx={{
                    position: "absolute", bottom: 8, left: 8, right: 8,
                    display: "flex", alignItems: "center", gap: 0.5,
                    zIndex: 10,
                  }}
                >
                  <IconButton
                    size="small"
                    onClick={() => filmstripRef.current?.scrollBy({ left: -300, behavior: "smooth" })}
                    sx={{ bgcolor: "rgba(0,0,0,0.6)", color: "#fff", flexShrink: 0, "&:hover": { bgcolor: "rgba(0,0,0,0.8)" } }}
                  >
                    <Box component="svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                      <path d="M15 18l-6-6 6-6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </Box>
                  </IconButton>
                  <Box
                    ref={filmstripRef}
                    sx={{
                      display: "flex", flexWrap: "nowrap", gap: 1, overflowX: "auto",
                      scrollBehavior: "smooth",
                      scrollbarWidth: "none",
                      "&::-webkit-scrollbar": { display: "none" },
                      bgcolor: theme.palette.mode === "dark" ? "rgba(50,50,50,0.9)" : "rgba(255,255,255,0.9)",
                      borderRadius: 1.5, p: 0.75,
                    }}
                  >
                    {Object.entries(imageFiles).map(([name, data]) => (
                      <Box
                        key={name}
                        data-filmstrip-name={name}
                        onClick={() => goToImage(name)}
                        sx={{
                          position: "relative", flexShrink: 0, width: 56, height: 56, borderRadius: "8px",
                          overflow: "hidden", cursor: "pointer",
                          border: "2px solid",
                          borderColor: name === selectedImageName ? "#0073EA" : "rgba(0,0,0,0.1)",
                          boxShadow: name === selectedImageName ? "0 0 0 2px rgba(0,115,234,0.35)" : "none",
                          transition: "border-color 0.15s, box-shadow 0.15s",
                        }}
                      >
                        {data.preview ? (
                          <Box component="img" src={data.preview} alt={name} sx={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />
                        ) : (
                          <Box sx={{ width: "100%", height: "100%", bgcolor: "action.hover" }} />
                        )}
                      </Box>
                    ))}
                  </Box>
                  <IconButton
                    size="small"
                    onClick={() => filmstripRef.current?.scrollBy({ left: 300, behavior: "smooth" })}
                    sx={{ bgcolor: "rgba(0,0,0,0.6)", color: "#fff", flexShrink: 0, "&:hover": { bgcolor: "rgba(0,0,0,0.8)" } }}
                  >
                    <Box component="svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor">
                      <path d="M9 18l6-6-6-6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </Box>
                  </IconButton>
                </Box>
              </>
            )}
          </Box>
        </Paper>

        {/* Right Panel: Labels */}
        <Paper variant="outlined" sx={{ display: "flex", flexDirection: "column", height: "100%" }}>
          <Box sx={{ p: 2, bgcolor: "action.hover" }}>
            <Typography variant="subtitle2" fontWeight="bold">
              OBJECT LABELS
            </Typography>
          </Box>
          <Divider />

          {/* Class Selection */}
          {allLabelClasses.length > 0 && (
            <Box sx={{ p: 1.5, borderBottom: "1px solid #333" }}>
              <Typography variant="caption" color="text.secondary" gutterBottom display="block">
                QUICK SELECT CLASS:
              </Typography>
              <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                {allLabelClasses.map((cls) => {
                  const isSelectedForNext = activeDrawClass === cls;
                  const isSelectedForCurrent =
                    editingId &&
                    imageFiles[selectedImageName!]?.labels.find((l) => l.id === editingId)?.name === cls;
                  const isActive = isSelectedForNext || isSelectedForCurrent;

                  return (
                      <Chip
                        key={cls}
                        label={cls}
                        size="small"
                        onClick={() => {
                          if (selectedImageName && editingId) {
                            updateLabelName(selectedImageName, editingId, cls);
                          } else {
                            setActiveDrawClass(activeDrawClass === cls ? null : cls);
                          }
                        }}
                        sx={(theme) => {
                          const activeColor = getColorFromName(cls);

                          return {
                            bgcolor: isActive
                              ? activeColor
                              : theme.palette.action.hover,

                            color: isActive
                              ? theme.palette.getContrastText(activeColor)
                              : theme.palette.text.primary,

                            fontSize: "0.7rem",
                            mb: 0.5,
                            border: isActive
                              ? `2px solid ${activeColor}`
                              : `1px solid ${theme.palette.divider}`,

                            fontWeight: isActive ? "bold" : "normal",
                            cursor: "pointer",

                            "&:hover": {
                              bgcolor: isActive
                                ? activeColor
                                : theme.palette.action.selected,
                            },
                          };
                        }}
                      />
                  );
                })}
              </Stack>
            </Box>
          )}

          {/* Label List — minHeight locked to a full page's worth of rows so
              the panel (and everything sharing its row, e.g. the canvas)
              doesn't visibly shrink/shift when a later page has fewer than
              LABELS_PER_PAGE items on it. Split into a scrollable items area
              (flex: 1) + a pagination row pinned to the bottom via mt: "auto"
              — otherwise pagination just sat right under however many items
              happened to be on the page, floating in the middle of all the
              reserved empty space on a short last page. */}
          <Box sx={{ p: 2, flex: 1, minHeight: LABELS_PER_PAGE * LABEL_ITEM_HEIGHT, display: "flex", flexDirection: "column" }}>
            <Box sx={{ flex: 1, overflowY: "auto" }}>
              {selectedImageName &&
                (imageFiles[selectedImageName]?.labels ?? [])
                  .slice((labelsPage - 1) * LABELS_PER_PAGE, labelsPage * LABELS_PER_PAGE)
                  .map((l) => (
                  <Paper key={l.id} variant="outlined" sx={{ p: 1.5, mb: 1 }}>
                    <Stack direction="row" alignItems="center" spacing={1}>
                      <Chip
                        label={l.type === "bbox" ? "BOX" : "POLY"}
                        size="small"
                        sx={{
                          fontSize: "0.6rem",
                          height: 20,
                          color: "#fff",
                          // Match the exact color this label is drawn with on
                          // the canvas (see getColorFromName usage in the
                          // draw effect) instead of a fixed blue/purple by
                          // type — makes it obvious at a glance which sidebar
                          // row corresponds to which box in the image.
                          bgcolor: getColorFromName(l.name),
                        }}
                      />
                      {editingId === l.id ? (
                        <TextField
                          fullWidth
                          size="small"
                          variant="standard"
                          autoFocus
                          value={l.name}
                          onChange={(e) => updateLabelName(selectedImageName, l.id, e.target.value)}
                          onBlur={() => setEditingId(null)}
                          onKeyDown={(e) => e.key === "Enter" && setEditingId(null)}
                        />
                      ) : (
                        <Typography
                          variant="body2"
                          sx={{
                            flex: 1,
                            fontWeight: "bold",
                            cursor: "pointer",
                          }}
                          onClick={() => setEditingId(l.id)}
                        >
                          {l.name}
                        </Typography>
                      )}
                      <IconButton size="small" color="error" onClick={() => deleteLabel(selectedImageName, l.id)}>
                        <Trash2 size={14} />
                      </IconButton>
                    </Stack>
                  </Paper>
                ))}
            </Box>
            {selectedImageName && labelsPageCount > 1 && (
              <Stack alignItems="center" sx={{ mt: "auto", pt: 1, flexShrink: 0 }}>
                <Pagination
                  count={labelsPageCount}
                  page={labelsPage}
                  onChange={(_, page) => setLabelsPage(page)}
                  size="small"
                  color="primary"
                />
              </Stack>
            )}
          </Box>

          {/* Export Section */}
          <Divider />
          <Box
              sx={{
                mt: 2,
                p: 1.5,
                bgcolor: "rgba(0,230,118,0.1)",
                borderRadius: 1,
              }}
            >
              <Stack spacing={0.5}>
                <Typography variant="caption" color="text.secondary">
                  Total Images: <strong>{Object.keys(imageFiles).length}</strong>
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Labeled: <strong style={{ color: greenPrimary }}>{getLabeledImagesCount()}</strong>
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Total Objects: <strong>{getTotalLabels()}</strong>
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Classes: <strong>{allLabelClasses.length}</strong>
                </Typography>
              </Stack>
            </Box>
            <Box sx={{ p: 2, bgcolor: "rgba(0,230,118,0.05)" }}>
  <Typography variant="caption" fontWeight="bold" gutterBottom display="block" sx={{ mb: 1 }}>
    SAVE ANNOTATIONS
  </Typography>

  <Stack spacing={1}>
    <Button
      fullWidth
      variant="contained"
      color="success"
      size="small"
      startIcon={savingAnnotations ? <CircularProgress size={16} color="inherit" /> : <Save size={16} />}
      onClick={handleSaveAnnotations}
      disabled={savingAnnotations || !selectedImageName || !imageFiles[selectedImageName]?.imageId}
      sx={{
        fontWeight: "bold",
        "&:disabled": {
          bgcolor: "action.disabledBackground",
        }
      }}
    >
      {savingAnnotations ? "Saving…" : "Save"}
    </Button>

    <Alert severity="info" sx={{ py: 0.5, fontSize: "0.7rem" }}>
      Saves the currently open image's boxes/labels to this dataset via the API.
    </Alert>
  </Stack>
</Box>
        </Paper>
      </Box>
    </Box>
  );
}
