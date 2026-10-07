package http

import (
	"ai-service/internal/domain"
	mediauc "ai-service/internal/usecase/media"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/middleware"
	"ai-service/pkg/storage"
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"path/filepath"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/go-chi/chi/v5"
)

// ── DTOs ─────────────────────────────────────────────────────────────────────

type CreateDatasetInput struct {
	ProjectKey string `path:"project_key"`
	Body       struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
}

type DatasetOutput struct {
	Body struct {
		Data mediauc.DatasetWithCount `json:"data"`
	}
}

type ListDatasetsInput struct {
	ProjectKey string `path:"project_key"`
}

type ListDatasetsOutput struct {
	Body struct {
		Data []mediauc.DatasetWithCount `json:"data"`
	}
}

type DatasetPathInput struct {
	ProjectKey string `path:"project_key"`
	DatasetID  string `path:"dataset_id"`
}

type CreateLabelInput struct {
	ProjectKey string `path:"project_key"`
	Body       struct {
		Name  string `json:"name"`
		Color string `json:"color,omitempty"`
	}
}

type LabelOutput struct {
	Body struct {
		Data *domain.Label `json:"data"`
	}
}

type ListLabelsInput struct {
	ProjectKey string `path:"project_key"`
}

type ListLabelsOutput struct {
	Body struct {
		Data []domain.Label `json:"data"`
	}
}

type LabelPathInput struct {
	ProjectKey string `path:"project_key"`
	LabelID    string `path:"label_id"`
}

type ListImagesInput struct {
	DatasetID string `path:"dataset_id"`
	Limit     int    `query:"limit"`
	Offset    int    `query:"offset"`
}

type ListImagesOutput struct {
	Body struct {
		Data  []domain.ImageWithCount `json:"data"`
		Total int                     `json:"total"`
	}
}

type DatasetIDInput struct {
	DatasetID string `path:"dataset_id"`
}

type DatasetLabelStatsOutput struct {
	Body struct {
		Data *domain.DatasetLabelStats `json:"data"`
	}
}

type ImagePathInput struct {
	ImageID string `path:"image_id"`
}

type ImageOutput struct {
	Body struct {
		Data *domain.Image `json:"data"`
	}
}

type GetAnnotationsInput struct {
	ImageID string `path:"image_id"`
}

type GetAnnotationsOutput struct {
	Body struct {
		Data []domain.Annotation `json:"data"`
	}
}

type SaveAnnotationsInput struct {
	ImageID string `path:"image_id"`
	Body    struct {
		Annotations []mediauc.AnnotationInput `json:"annotations"`
	}
}

type SaveAnnotationsOutput struct {
	Body struct {
		Data []domain.Annotation `json:"data"`
	}
}

type UpdateLabelInput struct {
	ProjectKey string `path:"project_key"`
	LabelID    string `path:"label_id"`
	Body       struct {
		Name  string `json:"name"`
		Color string `json:"color,omitempty"`
	}
}

type AnnotationPathInput struct {
	AnnotationID string `path:"annotation_id"`
}

type UpdateAnnotationInput struct {
	AnnotationID string `path:"annotation_id"`
	Body         mediauc.AnnotationInput
}

type AnnotationOutput struct {
	Body struct {
		Data *domain.Annotation `json:"data"`
	}
}

// ── Handler ──────────────────────────────────────────────────────────────────

type MediaHandler struct {
	mediaUC   *mediauc.UseCase
	projectUC *projectuc.UseCase
	storage   *storage.S3
}

func NewMediaHandler(
	api huma.API,
	router chi.Router,
	mediaUC *mediauc.UseCase,
	projectUC *projectuc.UseCase,
	s3 *storage.S3,
) {
	h := &MediaHandler{mediaUC: mediaUC, projectUC: projectUC, storage: s3}

	// Datasets
	huma.Register(api, huma.Operation{
		OperationID: "create-dataset",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/datasets",
		Summary:     "Create dataset",
		Tags:        []string{"Datasets"},
		Description: `Creates an empty dataset within a project — a named container images get uploaded into (via the raw upload/import routes below) and later get split train/val/test for a training job. A project can have any number of datasets.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.createDataset)

	huma.Register(api, huma.Operation{
		OperationID: "list-datasets",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/datasets",
		Summary:     "List datasets",
		Tags:        []string{"Datasets"},
		Description: `Lists a project's datasets, each with its current image count included — this is the count used everywhere else in the UI (dataset picker dropdowns, the Datasets tab table) so callers don't need a separate per-dataset count query.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listDatasets)

	huma.Register(api, huma.Operation{
		OperationID: "delete-dataset",
		Method:      http.MethodDelete,
		Path:        "/v1/projects/{project_key}/datasets/{dataset_id}",
		Summary:     "Delete dataset",
		Tags:        []string{"Datasets"},
		Description: `Permanently deletes a dataset and cascades to every image and annotation inside it. Does not delete any model version that was already trained from this dataset in the past — trained artifacts are independent of the dataset that produced them once training completes.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.deleteDataset)

	// Labels
	huma.Register(api, huma.Operation{
		OperationID: "create-label",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/labels",
		Summary:     "Create label",
		Tags:        []string{"Labels"},
		Description: `Creates a new annotation class (e.g. "bolt", "scratch", "verify_ok") for a project. Labels are project-scoped, not dataset-scoped — the same label set is shared across every dataset in the project, and is what training jobs use to build the model's class list. ` + "`color`" + ` is optional, used purely for the annotation UI's bounding-box color.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.createLabel)

	huma.Register(api, huma.Operation{
		OperationID: "list-labels",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/labels",
		Summary:     "List labels",
		Tags:        []string{"Labels"},
		Description: `Lists every label defined for a project. The order/index of this list matters for training — it becomes the model's class index mapping, so deleting and re-creating labels changes class indices for any training job run afterward.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listLabels)

	huma.Register(api, huma.Operation{
		OperationID: "delete-label",
		Method:      http.MethodDelete,
		Path:        "/v1/projects/{project_key}/labels/{label_id}",
		Summary:     "Delete label",
		Tags:        []string{"Labels"},
		Description: `Deletes a label definition. Existing annotations that used this label are not automatically cleaned up or reassigned — check for orphaned annotation references before deleting a label that's already in active use, since dataset export for training will simply skip annotations whose label no longer resolves.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.deleteLabel)

	// Images (list + get metadata via Huma; upload + stream via chi)
	huma.Register(api, huma.Operation{
		OperationID: "list-images",
		Method:      http.MethodGet,
		Path:        "/v1/datasets/{dataset_id}/images",
		Summary:     "List images in dataset",
		Tags:        []string{"Images"},
		Description: `Lists images within one dataset with pagination (` + "`?limit=&offset=`" + `, default limit 50, max 100). Returns metadata only (filename, dimensions, annotation count) — not the image bytes themselves; fetch those separately via the raw ` + "`GET /v1/images/{imageId}/data`" + ` route once you have an image's ID from this list.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listImages)

	huma.Register(api, huma.Operation{
		OperationID: "get-dataset-label-stats",
		Method:      http.MethodGet,
		Path:        "/v1/datasets/{dataset_id}/label-stats",
		Summary:     "Count annotations per label in a dataset",
		Tags:        []string{"Images"},
		Description: `Labeling progress for one dataset: total images, images with at least one annotation, total annotations (objects), and per label the number of annotations and of distinct images carrying it, most-used first. Annotations without a label are reported with ` + "`label_id: null`" + `. Requires read access to the dataset's project.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.datasetLabelStats)

	huma.Register(api, huma.Operation{
		OperationID: "get-image",
		Method:      http.MethodGet,
		Path:        "/v1/images/{image_id}",
		Summary:     "Get image metadata",
		Tags:        []string{"Images"},
		Description: `Fetches one image's metadata (dimensions, storage key, upload date) by ID. Access is authorized by walking up to the image's parent dataset's parent project — so this works from just an image ID without the caller needing to already know which project/dataset it belongs to.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getImage)

	huma.Register(api, huma.Operation{
		OperationID: "delete-image",
		Method:      http.MethodDelete,
		Path:        "/v1/images/{image_id}",
		Summary:     "Delete image",
		Tags:        []string{"Images"},
		Description: `Deletes one image, its stored file in MinIO, and every annotation on it — irreversible. Does not affect any model already trained on a dataset export that included this image; only future exports stop including it.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.deleteImage)

	// Annotations
	huma.Register(api, huma.Operation{
		OperationID: "get-annotations",
		Method:      http.MethodGet,
		Path:        "/v1/images/{image_id}/annotations",
		Summary:     "Get annotations for image",
		Tags:        []string{"Annotations"},
		Description: `Lists every annotation (bounding box or polygon) drawn on one image, each with its resolved label. Used to populate the annotation canvas when a user opens an image to label it.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getAnnotations)

	huma.Register(api, huma.Operation{
		OperationID: "save-annotations",
		Method:      http.MethodPut,
		Path:        "/v1/images/{image_id}/annotations",
		Summary:     "Replace all annotations for image",
		Tags:        []string{"Annotations"},
		Description: `**Full replace, not append or patch:** every annotation currently on this image is deleted and replaced atomically with exactly the list in the request body. This is what the manual annotation UI's "Save" button calls after a user finishes labeling an image — it always sends the complete current set of boxes/polygons, not just what changed.

For adding AI-generated annotations on top of existing manual ones without wiping them (the pre-label/predict worker flow), that's a separate internal-only, worker-authenticated endpoint (` + "`POST /internal/images/{imageID}/annotations/batch`" + `, see worker_handler.go) — not this one.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.saveAnnotations)

	huma.Register(api, huma.Operation{
		OperationID: "update-annotation",
		Method:      http.MethodPatch,
		Path:        "/v1/annotations/{annotation_id}",
		Summary:     "Update a single annotation",
		Tags:        []string{"Annotations"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.updateAnnotation)

	huma.Register(api, huma.Operation{
		OperationID: "delete-annotation",
		Method:      http.MethodDelete,
		Path:        "/v1/annotations/{annotation_id}",
		Summary:     "Delete a single annotation",
		Tags:        []string{"Annotations"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.deleteAnnotation)

	huma.Register(api, huma.Operation{
		OperationID: "update-label",
		Method:      http.MethodPatch,
		Path:        "/v1/projects/{project_key}/labels/{label_id}",
		Summary:     "Update label name or color",
		Tags:        []string{"Labels"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.updateLabel)

	// Raw chi routes — plain net/http handlers, not Huma-registered, because
	// they need multipart/form-data (file upload) or a raw byte stream
	// response (image download), neither of which fits Huma's typed
	// JSON-body model well. Auth is still JWT, just checked manually inside
	// each handler instead of via the requireAuth middleware wrapper.
	router.Post("/v1/datasets/{datasetId}/images/upload", h.uploadImage)
	router.Post("/v1/datasets/{datasetId}/images/import", h.importZip)
	router.Get("/v1/images/{imageId}/data", h.streamImage)
}

// ── Dataset handlers ──────────────────────────────────────────────────────────

func (h *MediaHandler) createDataset(ctx context.Context, input *CreateDatasetInput) (*DatasetOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	_ = claims
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionCreate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	d, err := h.mediaUC.CreateDataset(ctx, p.ID, input.Body.Name, input.Body.Description, caller.UserID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to create dataset")
	}
	out := &DatasetOutput{}
	out.Body.Data = mediauc.DatasetWithCount{Dataset: *d}
	return out, nil
}

func (h *MediaHandler) listDatasets(ctx context.Context, input *ListDatasetsInput) (*ListDatasetsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionRead); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	datasets, err := h.mediaUC.ListDatasets(ctx, p.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list datasets")
	}
	out := &ListDatasetsOutput{}
	out.Body.Data = datasets
	return out, nil
}

func (h *MediaHandler) deleteDataset(ctx context.Context, input *DatasetPathInput) (*struct{}, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionDelete); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	if err := h.mediaUC.DeleteDataset(ctx, input.DatasetID); err != nil {
		return nil, huma.Error500InternalServerError("failed to delete dataset")
	}
	return nil, nil
}

// ── Label handlers ────────────────────────────────────────────────────────────

func (h *MediaHandler) createLabel(ctx context.Context, input *CreateLabelInput) (*LabelOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionCreate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	l, err := h.mediaUC.CreateLabel(ctx, p.ID, input.Body.Name, input.Body.Color)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to create label")
	}
	out := &LabelOutput{}
	out.Body.Data = l
	return out, nil
}

func (h *MediaHandler) listLabels(ctx context.Context, input *ListLabelsInput) (*ListLabelsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionRead); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	labels, err := h.mediaUC.ListLabels(ctx, p.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list labels")
	}
	out := &ListLabelsOutput{}
	out.Body.Data = labels
	return out, nil
}

func (h *MediaHandler) deleteLabel(ctx context.Context, input *LabelPathInput) (*struct{}, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionDelete); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	if err := h.mediaUC.DeleteLabel(ctx, input.LabelID); err != nil {
		return nil, huma.Error500InternalServerError("failed to delete label")
	}
	return nil, nil
}

// ── Image handlers ────────────────────────────────────────────────────────────

func (h *MediaHandler) listImages(ctx context.Context, input *ListImagesInput) (*ListImagesOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	dataset, err := h.mediaUC.GetDataset(ctx, input.DatasetID)
	if err != nil {
		return nil, huma.Error404NotFound("dataset not found")
	}
	if err := h.projectUC.Authorize(ctx, dataset.ProjectID, caller, domain.ProjectActionRead); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	limit := input.Limit
	if limit == 0 {
		limit = 50
	}
	images, total, err := h.mediaUC.ListImages(ctx, input.DatasetID, limit, input.Offset)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list images")
	}
	out := &ListImagesOutput{}
	out.Body.Data = images
	out.Body.Total = total
	return out, nil
}

func (h *MediaHandler) datasetLabelStats(ctx context.Context, input *DatasetIDInput) (*DatasetLabelStatsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	dataset, err := h.mediaUC.GetDataset(ctx, input.DatasetID)
	if err != nil {
		return nil, huma.Error404NotFound("dataset not found")
	}
	if err := h.projectUC.Authorize(ctx, dataset.ProjectID, caller, domain.ProjectActionRead); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	stats, err := h.mediaUC.DatasetLabelStats(ctx, input.DatasetID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to count annotations")
	}
	out := &DatasetLabelStatsOutput{}
	out.Body.Data = stats
	return out, nil
}

func (h *MediaHandler) getImage(ctx context.Context, input *ImagePathInput) (*ImageOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	img, err := h.mediaUC.GetImage(ctx, input.ImageID)
	if err != nil {
		return nil, huma.Error404NotFound("image not found")
	}
	dataset, err := h.mediaUC.GetDataset(ctx, img.DatasetID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to resolve dataset")
	}
	if err := h.projectUC.Authorize(ctx, dataset.ProjectID, caller, domain.ProjectActionRead); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	out := &ImageOutput{}
	out.Body.Data = img
	return out, nil
}

func (h *MediaHandler) deleteImage(ctx context.Context, input *ImagePathInput) (*struct{}, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	img, err := h.mediaUC.GetImage(ctx, input.ImageID)
	if err != nil {
		return nil, huma.Error404NotFound("image not found")
	}
	dataset, err := h.mediaUC.GetDataset(ctx, img.DatasetID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to resolve dataset")
	}
	if err := h.projectUC.Authorize(ctx, dataset.ProjectID, caller, domain.ProjectActionDelete); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	if err := h.mediaUC.DeleteImage(ctx, input.ImageID); err != nil {
		return nil, huma.Error500InternalServerError("failed to delete image")
	}
	return nil, nil
}

// ── Annotation handlers ───────────────────────────────────────────────────────

func (h *MediaHandler) getAnnotations(ctx context.Context, input *GetAnnotationsInput) (*GetAnnotationsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	img, err := h.mediaUC.GetImage(ctx, input.ImageID)
	if err != nil {
		return nil, huma.Error404NotFound("image not found")
	}
	dataset, err := h.mediaUC.GetDataset(ctx, img.DatasetID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to resolve dataset")
	}
	if err := h.projectUC.Authorize(ctx, dataset.ProjectID, caller, domain.ProjectActionRead); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	annotations, err := h.mediaUC.GetAnnotations(ctx, input.ImageID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to get annotations")
	}
	out := &GetAnnotationsOutput{}
	out.Body.Data = annotations
	return out, nil
}

func (h *MediaHandler) saveAnnotations(ctx context.Context, input *SaveAnnotationsInput) (*SaveAnnotationsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	img, err := h.mediaUC.GetImage(ctx, input.ImageID)
	if err != nil {
		return nil, huma.Error404NotFound("image not found")
	}
	dataset, err := h.mediaUC.GetDataset(ctx, img.DatasetID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to resolve dataset")
	}
	if err := h.projectUC.Authorize(ctx, dataset.ProjectID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	saved, err := h.mediaUC.SaveAnnotations(ctx, input.ImageID, input.Body.Annotations)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to save annotations")
	}
	out := &SaveAnnotationsOutput{}
	out.Body.Data = saved
	return out, nil
}

// ── Raw chi routes ────────────────────────────────────────────────────────────

// uploadImage handles multipart/form-data image upload.
// Route: POST /v1/datasets/{datasetId}/images/upload
//
// Uploads a single image file (multipart field name "image") into a dataset.
// The file goes to MinIO first, then a metadata row is inserted; if the DB
// insert fails after a successful upload, the orphaned MinIO object is
// cleaned up automatically (see mediauc.UploadImage) so a failed request
// never leaves a dangling file with no matching record. Content-Type is read
// from the multipart part if present, otherwise sniffed from the first 512
// bytes. Requires create permission on the dataset's project.
func (h *MediaHandler) uploadImage(w http.ResponseWriter, r *http.Request) {
	claims := middleware.ClaimsFrom(r.Context())
	if claims == nil {
		http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
		return
	}
	caller := projectuc.Caller{
		UserID:     claims.UserID,
		IsAdmin: claims.IsAdmin,
	}

	datasetID := chi.URLParam(r, "datasetId")
	dataset, err := h.mediaUC.GetDataset(r.Context(), datasetID)
	if err != nil {
		http.Error(w, `{"error":"dataset not found"}`, http.StatusNotFound)
		return
	}
	if err := h.projectUC.Authorize(r.Context(), dataset.ProjectID, caller, domain.ProjectActionCreate); err != nil {
		http.Error(w, `{"error":"access denied"}`, http.StatusForbidden)
		return
	}

	cleanup, ok := parseLimitedMultipart(w, r, maxImageUploadBytes)
	if !ok {
		return
	}
	defer cleanup()
	file, header, err := r.FormFile("image")
	if err != nil {
		http.Error(w, `{"error":"missing image field"}`, http.StatusBadRequest)
		return
	}
	defer file.Close()

	// Try to get content-type from form; fallback to header detection
	contentType := header.Header.Get("Content-Type")
	if contentType == "" {
		buf := make([]byte, 512)
		n, _ := file.Read(buf)
		contentType = http.DetectContentType(buf[:n])
		// Seek back (multipart.File implements io.Seeker)
		if seeker, ok := file.(io.Seeker); ok {
			_, _ = seeker.Seek(0, io.SeekStart)
		}
	}

	img, err := h.mediaUC.UploadImage(r.Context(), datasetID, header.Filename, contentType, header.Size, file)
	if err != nil {
		http.Error(w, `{"error":"upload failed"}`, http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]interface{}{"data": img})
}

// importZip unpacks a .zip archive into a dataset.
// Route: POST /v1/datasets/{datasetId}/images/import
//
// Auto-detects YOLO format by checking for data.yaml in the zip root.
// YOLO zip (data.yaml + images/ + labels/): imports images from all splits
// (train/valid/test) merged into one dataset and creates bbox annotations from
// the paired .txt files. Labels from data.yaml are created in the project if
// they don't already exist.
// Plain zip (no data.yaml): imports every image file found, skips non-images.
// Response: {"imported": N, "skipped": M} or {"imported": N, "skipped": M, "annotations_created": K}
func (h *MediaHandler) importZip(w http.ResponseWriter, r *http.Request) {
	claims := middleware.ClaimsFrom(r.Context())
	if claims == nil {
		http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
		return
	}
	caller := projectuc.Caller{
		UserID:  claims.UserID,
		IsAdmin: claims.IsAdmin,
	}

	datasetID := chi.URLParam(r, "datasetId")
	dataset, err := h.mediaUC.GetDataset(r.Context(), datasetID)
	if err != nil {
		http.Error(w, `{"error":"dataset not found"}`, http.StatusNotFound)
		return
	}
	if err := h.projectUC.Authorize(r.Context(), dataset.ProjectID, caller, domain.ProjectActionCreate); err != nil {
		http.Error(w, `{"error":"access denied"}`, http.StatusForbidden)
		return
	}

	cleanup, ok := parseLimitedMultipart(w, r, maxZipUploadBytes)
	if !ok {
		return
	}
	defer cleanup()
	file, _, err := r.FormFile("file")
	if err != nil {
		http.Error(w, `{"error":"missing file field"}`, http.StatusBadRequest)
		return
	}
	defer file.Close()

	buf, err := io.ReadAll(io.LimitReader(file, maxZipUploadBytes))
	if err != nil {
		http.Error(w, `{"error":"failed to read file"}`, http.StatusInternalServerError)
		return
	}

	zr, err := zip.NewReader(bytes.NewReader(buf), int64(len(buf)))
	if err != nil {
		http.Error(w, `{"error":"invalid zip file"}`, http.StatusBadRequest)
		return
	}

	// Auto-detect YOLO format by presence of data.yaml
	isYolo := false
	for _, f := range zr.File {
		if f.Name == "data.yaml" || strings.HasSuffix(f.Name, "/data.yaml") {
			isYolo = true
			break
		}
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)

	if isYolo {
		result, err := h.mediaUC.ImportYolo(r.Context(), datasetID, dataset.ProjectID, claims.UserID, buf)
		if err != nil {
			// WriteHeader already sent — write error into body
			_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
			return
		}
		_ = json.NewEncoder(w).Encode(result)
		return
	}

	// Plain zip — images only
	imageExts := map[string]string{
		".jpg": "image/jpeg", ".jpeg": "image/jpeg",
		".png": "image/png", ".bmp": "image/bmp",
		".webp": "image/webp", ".gif": "image/gif",
	}
	imported, skipped := 0, 0
	for _, f := range zr.File {
		if f.FileInfo().IsDir() || strings.HasPrefix(filepath.Base(f.Name), ".") {
			continue
		}
		ext := strings.ToLower(filepath.Ext(f.Name))
		ct, ok := imageExts[ext]
		if !ok {
			skipped++
			continue
		}
		rc, err := f.Open()
		if err != nil {
			skipped++
			continue
		}
		_, uploadErr := h.mediaUC.UploadImage(r.Context(), datasetID, filepath.Base(f.Name), ct, int64(f.UncompressedSize64), rc)
		rc.Close()
		if uploadErr != nil {
			skipped++
			continue
		}
		imported++
	}
	_ = json.NewEncoder(w).Encode(map[string]int{"imported": imported, "skipped": skipped})
}

// streamImage proxies the image binary from S3 to the browser.
// Route: GET /v1/images/{imageId}/data
//
// Streams the actual image bytes (not metadata — see get-image for that)
// straight from MinIO through to the response, setting Content-Type from
// what was recorded at upload time. This is what every <img src=...> in the
// annotation UI points at. Requires read permission on the image's project,
// resolved the same way as get-image (image → dataset → project).
func (h *MediaHandler) streamImage(w http.ResponseWriter, r *http.Request) {
	claims := middleware.ClaimsFrom(r.Context())
	if claims == nil {
		http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
		return
	}
	caller := projectuc.Caller{
		UserID:     claims.UserID,
		IsAdmin: claims.IsAdmin,
	}

	imageID := chi.URLParam(r, "imageId")
	img, err := h.mediaUC.GetImage(r.Context(), imageID)
	if err != nil {
		http.Error(w, `{"error":"not found"}`, http.StatusNotFound)
		return
	}
	dataset, err := h.mediaUC.GetDataset(r.Context(), img.DatasetID)
	if err != nil {
		http.Error(w, `{"error":"internal error"}`, http.StatusInternalServerError)
		return
	}
	if err := h.projectUC.Authorize(r.Context(), dataset.ProjectID, caller, domain.ProjectActionRead); err != nil {
		http.Error(w, `{"error":"access denied"}`, http.StatusForbidden)
		return
	}

	if err := h.storage.Stream(r.Context(), img.StorageKey, w); err != nil {
		http.Error(w, `{"error":"failed to stream image"}`, http.StatusInternalServerError)
		return
	}
}

// ── helpers ───────────────────────────────────────────────────────────────────

func (h *MediaHandler) updateLabel(ctx context.Context, input *UpdateLabelInput) (*LabelOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	l, err := h.mediaUC.UpdateLabel(ctx, input.LabelID, input.Body.Name, input.Body.Color)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to update label")
	}
	out := &LabelOutput{}
	out.Body.Data = l
	return out, nil
}

func (h *MediaHandler) updateAnnotation(ctx context.Context, input *UpdateAnnotationInput) (*AnnotationOutput, error) {
	_, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	a, err := h.mediaUC.UpdateSingleAnnotation(ctx, input.AnnotationID, input.Body)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to update annotation")
	}
	out := &AnnotationOutput{}
	out.Body.Data = a
	return out, nil
}

func (h *MediaHandler) deleteAnnotation(ctx context.Context, input *AnnotationPathInput) (*struct{}, error) {
	_, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.mediaUC.DeleteSingleAnnotation(ctx, input.AnnotationID); err != nil {
		return nil, huma.Error500InternalServerError("failed to delete annotation")
	}
	return nil, nil
}

func (h *MediaHandler) callerFromCtx(ctx context.Context) (*domain.TokenClaims, projectuc.Caller, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, projectuc.Caller{}, huma.Error401Unauthorized("unauthorized")
	}
	caller := projectuc.Caller{
		UserID:     claims.UserID,
		IsAdmin: claims.IsAdmin,
	}
	return claims, caller, nil
}

func projectErr(err error) error {
	switch err {
	case projectuc.ErrNotFound:
		return huma.Error404NotFound("project not found")
	case projectuc.ErrForbidden:
		return huma.Error403Forbidden("access denied")
	default:
		return huma.Error500InternalServerError("server error")
	}
}
