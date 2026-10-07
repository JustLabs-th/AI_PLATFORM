import { aiFetch } from "@/lib/aiAuth";

export interface DatasetImage {
  id: string;
  dataset_id: string;
  filename?: string;
  content_type?: string;
  width?: number;
  height?: number;
  size_bytes?: number;
  created_at: string;
  annotation_count: number;
}

/**
 * Normalized (0–1) coordinates relative to image dimensions — matches ai-service's BBox exactly.
 * Never raw pixels. YOLO convention: `x`/`y` is the box CENTRE, `w`/`h` its size. The old
 * frontend (`app/index/training-ai/LabelingTab.tsx`) reads/writes it the same way; converting to a
 * top-left corner for drawing is the consumer's job (see components/.../AnnotationCanvas.tsx).
 */
export interface BBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Annotation {
  id: string;
  image_id: string;
  label_id?: string;
  label_name?: string;
  bbox?: BBox;
  source: string;
  created_at: string;
  updated_at: string;
}

/** What PUT /v1/images/{id}/annotations expects per box — a subset of Annotation, no server-assigned fields. */
export interface AnnotationDraft {
  label_id: string | null;
  bbox: BBox;
}

const IMAGES_PAGE_SIZE = 24;

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.detail || body?.title || fallback;
}

/**
 * Read a response body that is expected to be JSON but might not be — an
 * empty body (204, or a bare 500 from chi's panic-recoverer, or a gateway
 * 502/504) makes `res.json()` throw a cryptic "Unexpected end of JSON
 * input". Always call this AFTER checking `res.ok`, having read the status
 * separately. Returns `null` for an empty body.
 */
async function readJsonBody(res: Response): Promise<{ data?: unknown; detail?: string; title?: string } | null> {
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { detail: text.trim() };
  }
}

/** GET /v1/datasets/{id}/images — metadata only, paginated; fetch bytes separately via fetchImageBlobUrl. */
export async function listImages(
  datasetId: string,
  offset = 0
): Promise<{ images: DatasetImage[]; total: number }> {
  const res = await aiFetch(`/datasets/${datasetId}/images?limit=${IMAGES_PAGE_SIZE}&offset=${offset}`);
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to load images"));
  return { images: (body.data ?? []) as DatasetImage[], total: Number(body.total) || 0 };
}

/** POST /v1/datasets/{id}/images/upload — one file per call; the caller loops for multi-file selection. */
export async function uploadImage(datasetId: string, file: File): Promise<DatasetImage> {
  const form = new FormData();
  form.append("image", file, file.name);
  const res = await aiFetch(`/datasets/${datasetId}/images/upload`, { method: "POST", body: form });
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, `Failed to upload ${file.name}`));
  return body.data as DatasetImage;
}

/** DELETE /v1/images/{id} — deletes the file and every annotation on it; irreversible. */
export async function deleteImage(imageId: string): Promise<void> {
  const res = await aiFetch(`/images/${imageId}`, { method: "DELETE" });
  if (!res.ok && res.status !== 204) {
    throw new Error(await readErrorMessage(res, "Failed to delete image"));
  }
}

/**
 * GET /v1/images/{id}/data returns raw image bytes and is JWT-gated by
 * header only — it doesn't end in "/stream", so it does NOT get the
 * query-param token fallback ai-service's auth middleware grants stream
 * routes (see pkg/middleware/auth.go). A plain `<img src="...">` can't
 * attach an Authorization header, so this fetches via aiFetch (which does)
 * and hands back a blob object URL for the caller to use as `src` instead.
 * Callers own revoking it (`URL.revokeObjectURL`) when done — see
 * hooks/useImageBlobUrl.ts.
 */
export async function fetchImageBlobUrl(imageId: string): Promise<string> {
  const res = await aiFetch(`/images/${imageId}/data`);
  if (!res.ok) throw new Error("Failed to load image");
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

/** Annotations per label across a dataset; `label_id` is null for unlabeled boxes. */
export interface LabelCount {
  label_id: string | null;
  label_name: string;
  count: number;
  image_count: number;
}

export interface DatasetLabelStats {
  total_images: number;
  labeled_images: number;
  total_objects: number;
  labels: LabelCount[];
}

/** GET /v1/datasets/{id}/label-stats — labeling progress for the whole dataset. */
export async function getDatasetLabelStats(datasetId: string): Promise<DatasetLabelStats> {
  const res = await aiFetch(`/datasets/${encodeURIComponent(datasetId)}/label-stats`);
  const body = await readJsonBody(res);
  if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to load label counts");
  const data = (body?.data ?? {}) as Partial<DatasetLabelStats>;
  return {
    total_images: Number(data.total_images) || 0,
    labeled_images: Number(data.labeled_images) || 0,
    total_objects: Number(data.total_objects) || 0,
    labels: Array.isArray(data.labels) ? data.labels : [],
  };
}

/** GET /v1/images/{id}/annotations */
export async function getAnnotations(imageId: string): Promise<Annotation[]> {
  const res = await aiFetch(`/images/${imageId}/annotations`);
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to load annotations"));
  return (body.data ?? []) as Annotation[];
}

/**
 * PUT /v1/images/{id}/annotations — a FULL REPLACE of every annotation on
 * the image, not an append (confirmed against ai-service's
 * usecase.SaveAnnotations -> repo.ReplaceAnnotations; a separate
 * AddAnnotations/append path exists but is only used by the AI pre-label
 * worker flow, never this endpoint). Always pass the complete current
 * annotation list for the image, including ones that didn't change —
 * passing only new/edited boxes silently deletes every other one.
 *
 * The backend registers this as `http.MethodPut` (media_handler.go) and the
 * production `frontend` calls it with PUT — POST here returns a bare 405.
 */
export async function saveAnnotations(imageId: string, boxes: AnnotationDraft[]): Promise<Annotation[]> {
  const res = await aiFetch(`/images/${imageId}/annotations`, {
    method: "PUT",
    body: {
      annotations: boxes.map((b) => ({
        label_id: b.label_id ?? undefined,
        bbox: b.bbox,
        source: "manual",
      })),
    },
  });
  const body = await readJsonBody(res);
  if (!res.ok) {
    const detail = body?.detail || body?.title;
    throw new Error(detail ? `Failed to save annotations: ${detail}` : `Failed to save annotations (HTTP ${res.status})`);
  }
  // The response's boxes carry no resolved `label_name`; callers that need
  // it (the side-panel list) should re-GET. An empty 200 body is treated
  // as "saved, nothing to echo back".
  return ((body?.data as Annotation[] | undefined) ?? []) as Annotation[];
}
