package http

import (
	"ai-service/internal/domain"
	captureuc "ai-service/internal/usecase/capture"
	edgeuc "ai-service/internal/usecase/edge"
	mediauc "ai-service/internal/usecase/media"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/middleware"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
	"github.com/go-chi/chi/v5"
)

// ── DTOs ─────────────────────────────────────────────────────────────────────

type CreateCaptureRequestInput struct {
	ProjectKey string `path:"project_key"`
	CameraID   string `path:"camera_id"`
	Body       struct {
		Kind      string  `json:"kind"`
		DatasetID *string `json:"dataset_id,omitempty"`
	}
}

type CreateRtspCaptureInput struct {
	ProjectKey string `path:"project_key"`
	Body       struct {
		RtspURL   string  `json:"rtsp_url"`
		Kind      string  `json:"kind"`
		DatasetID *string `json:"dataset_id,omitempty"`
	}
}

type captureAcceptedDTO struct {
	ID     string `json:"id"`
	Status string `json:"status"`
}

type CaptureRequestAcceptedOutput struct {
	Status int
	Body   struct {
		Data captureAcceptedDTO `json:"data"`
	}
}

type GetCaptureRequestInput struct {
	ProjectKey string `path:"project_key"`
	ID         string `path:"id"`
}

type CaptureRequestStatusOutput struct {
	Body struct {
		Data any `json:"data"`
	}
}

type captureStatusDTO struct {
	ID           string  `json:"id"`
	Status       string  `json:"status"`
	ErrorCode    *string `json:"error_code,omitempty"`
	ErrorMessage *string `json:"error_message,omitempty"`
}

type captureSnapshotDTO struct {
	ID       string `json:"id"`
	Status   string `json:"status"`
	ImageURL string `json:"image_url"`
}

type TestCameraInput struct {
	ProjectKey string `path:"project_key"`
	CameraID   string `path:"camera_id"`
}

// ── Handler ──────────────────────────────────────────────────────────────────

type CaptureHandler struct {
	captureUC *captureuc.UseCase
	edgeUC    *edgeuc.UseCase
	mediaUC   *mediauc.UseCase
	projectUC *projectuc.UseCase
}

func NewCaptureHandler(
	api huma.API,
	router chi.Router,
	captureUC *captureuc.UseCase,
	edgeUC *edgeuc.UseCase,
	mediaUC *mediauc.UseCase,
	projectUC *projectuc.UseCase,
) {
	h := &CaptureHandler{captureUC: captureUC, edgeUC: edgeUC, mediaUC: mediaUC, projectUC: projectUC}

	huma.Register(api, huma.Operation{
		OperationID:   "create-capture-request",
		Method:        http.MethodPost,
		Path:          "/v1/projects/{project_key}/cameras/{camera_id}/capture-requests",
		Summary:       "Request a camera capture via its Edge",
		Tags:          []string{"Capture"},
		Description:   `Asks the camera's owning Edge to grab one RTSP frame. This is async — the Edge is only reachable via its own long-poll loop, so the response is a 202 with a pending request ID; poll GET .../capture-requests/{id} (typically every 1-2s) until the status is terminal. kind="snapshot" is a throwaway preview (dataset_id must be omitted); kind="dataset_capture" persists the frame into dataset_id (required, must belong to the same project as the camera).`,
		Middlewares:   huma.Middlewares{requireAuth},
		DefaultStatus: http.StatusAccepted,
	}, h.createCaptureRequest)

	huma.Register(api, huma.Operation{
		OperationID:   "create-rtsp-capture",
		Method:        http.MethodPost,
		Path:          "/v1/projects/{project_key}/rtsp-captures",
		Summary:       "Request a capture from a caller-supplied RTSP URL (no Edge)",
		Tags:          []string{"Capture"},
		Description:   `Asks ai-service itself to connect directly to rtsp_url and grab one frame — no Edge involved, no pre-registered camera. Disabled by default; the deployment must set RTSP_ALLOWED_CIDRS/RTSP_ALLOWED_PORTS or every request fails with network_not_allowed. rtsp_url is never persisted (it may embed credentials) — only held in memory for the capture. Same async 202+poll contract as the Edge-relayed endpoint: poll GET .../capture-requests/{id}.`,
		Middlewares:   huma.Middlewares{requireAuth},
		DefaultStatus: http.StatusAccepted,
	}, h.createRtspCapture)

	huma.Register(api, huma.Operation{
		OperationID: "get-capture-request",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/capture-requests/{id}",
		Summary:     "Poll a capture request",
		Tags:        []string{"Capture"},
		Description: `Returns the current status of a capture request (Edge-relayed or backend-direct — same shape either way). While pending/in_progress or on failure/timeout, returns {id, status, error_code?, error_message?}. On success: kind="snapshot" returns a 60s presigned image_url; kind="dataset_capture" returns the created dataset Image's metadata.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getCaptureRequest)

	huma.Register(api, huma.Operation{
		OperationID:   "test-camera",
		Method:        http.MethodPost,
		Path:          "/v1/projects/{project_key}/cameras/{camera_id}/test",
		Summary:       "Test camera connectivity",
		Tags:          []string{"Capture"},
		Description:   `Thin wrapper over the capture-requests flow: creates a kind="snapshot" request with no dataset, so testing a camera's connectivity reuses the exact same Edge long-poll/FFmpeg path as a real preview. Returns the same 202 {id, status} shape as the generic endpoint — poll the same GET .../capture-requests/{id} route for the result.`,
		Middlewares:   huma.Middlewares{requireAuth},
		DefaultStatus: http.StatusAccepted,
	}, h.testCamera)

	// Edge-facing: per-device bearer token, raw chi (long-poll + multipart result).
	router.Get("/v1/edge/capture-requests", h.pollCaptureRequests)
	router.Post("/v1/edge/capture-requests/{id}/result", h.postCaptureResult)
}

func captureCallerFromCtx(ctx context.Context) (projectuc.Caller, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return projectuc.Caller{}, huma.Error401Unauthorized("unauthorized")
	}
	return projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}, nil
}

func (h *CaptureHandler) createCaptureRequest(ctx context.Context, input *CreateCaptureRequestInput) (*CaptureRequestAcceptedOutput, error) {
	caller, err := captureCallerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	camera, err := h.edgeUC.GetCamera(ctx, input.CameraID)
	if err != nil {
		return nil, huma.Error404NotFound("camera not found")
	}
	edge, err := h.edgeUC.GetByID(ctx, camera.EdgeID)
	if err != nil || edge.AssignedProjectID() != p.ID {
		return nil, huma.Error404NotFound("camera not found")
	}

	action := domain.ProjectActionRead
	if input.Body.Kind == domain.CaptureKindDatasetCapture {
		action = domain.ProjectActionCreate
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, action); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}

	cr, err := h.captureUC.Create(ctx, camera, p.ID, caller.UserID, input.Body.Kind, input.Body.DatasetID)
	if err != nil {
		return nil, captureErr(err)
	}
	return acceptedOutput(cr), nil
}

func (h *CaptureHandler) createRtspCapture(ctx context.Context, input *CreateRtspCaptureInput) (*CaptureRequestAcceptedOutput, error) {
	caller, err := captureCallerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}

	action := domain.ProjectActionRead
	if input.Body.Kind == domain.CaptureKindDatasetCapture {
		action = domain.ProjectActionCreate
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, action); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}

	cr, err := h.captureUC.CreateDirect(ctx, input.Body.RtspURL, p.ID, caller.UserID, input.Body.Kind, input.Body.DatasetID)
	if err != nil {
		return nil, captureErr(err)
	}
	return acceptedOutput(cr), nil
}

func acceptedOutput(cr *domain.CaptureRequest) *CaptureRequestAcceptedOutput {
	// huma uses this Status field's literal value (never falls back to the
	// operation's DefaultStatus when the field is present), so it must
	// always be set explicitly or huma panics trying to WriteHeader(0).
	out := &CaptureRequestAcceptedOutput{Status: http.StatusAccepted}
	out.Body.Data.ID = cr.ID
	out.Body.Data.Status = cr.Status
	return out
}

func (h *CaptureHandler) testCamera(ctx context.Context, input *TestCameraInput) (*CaptureRequestAcceptedOutput, error) {
	create := &CreateCaptureRequestInput{ProjectKey: input.ProjectKey, CameraID: input.CameraID}
	create.Body.Kind = domain.CaptureKindSnapshot
	return h.createCaptureRequest(ctx, create)
}

func (h *CaptureHandler) getCaptureRequest(ctx context.Context, input *GetCaptureRequestInput) (*CaptureRequestStatusOutput, error) {
	caller, err := captureCallerFromCtx(ctx)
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

	cr, err := h.captureUC.GetForBrowser(ctx, input.ID, p.ID)
	if err != nil {
		return nil, captureErr(err)
	}

	out := &CaptureRequestStatusOutput{}
	switch {
	case cr.Status == domain.CaptureStatusSucceeded && cr.Kind == domain.CaptureKindSnapshot:
		url, err := h.captureUC.PresignSnapshotURL(ctx, cr)
		if err != nil {
			return nil, huma.Error500InternalServerError("failed to presign snapshot")
		}
		out.Body.Data = captureSnapshotDTO{ID: cr.ID, Status: cr.Status, ImageURL: url}
	case cr.Status == domain.CaptureStatusSucceeded && cr.Kind == domain.CaptureKindDatasetCapture:
		if cr.ResultImageID == nil {
			return nil, huma.Error500InternalServerError("capture succeeded without an image")
		}
		img, err := h.mediaUC.GetImage(ctx, *cr.ResultImageID)
		if err != nil {
			return nil, huma.Error500InternalServerError("failed to load captured image")
		}
		out.Body.Data = img
	default:
		out.Body.Data = captureStatusDTO{ID: cr.ID, Status: cr.Status, ErrorCode: cr.ErrorCode, ErrorMessage: cr.ErrorMessage}
	}
	return out, nil
}

// ── Edge-facing (raw chi, per-device bearer token) ──────────────────────────

// GET /v1/edge/capture-requests
// Auth: Bearer <edge_api_token>
// Long-polls (bounded server-side) for a pending capture request belonging
// to the authenticated Edge; 204 on timeout, 200 {data:{...}} on a claim.
func (h *CaptureHandler) pollCaptureRequests(w http.ResponseWriter, r *http.Request) {
	token := extractBearerToken(r)
	if token == "" {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil || edge == nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	cr, err := h.captureUC.LongPollForEdge(r.Context(), edge.ID)
	if err != nil {
		jsonError(w, "poll failed", http.StatusInternalServerError)
		return
	}
	if cr == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}

	if cr.CameraID == nil {
		jsonError(w, "capture request has no camera_id", http.StatusInternalServerError)
		return
	}
	camera, err := h.edgeUC.GetCamera(r.Context(), *cr.CameraID)
	if err != nil {
		jsonError(w, "camera not found", http.StatusInternalServerError)
		return
	}
	jsonOK(w, map[string]any{"data": map[string]any{
		"id":         cr.ID,
		"kind":       cr.Kind,
		"camera_key": camera.CameraKey,
		"dataset_id": cr.DatasetID,
	}})
}

// POST /v1/edge/capture-requests/{id}/result
// Auth: Bearer <edge_api_token>
// dataset_capture success: JSON {"image_id": "..."} (edge already uploaded via
// the existing images/upload endpoint). snapshot success: multipart "image".
// Either kind, failure: JSON {"status":"failed","error_code":"...","error_message":"..."}.
func (h *CaptureHandler) postCaptureResult(w http.ResponseWriter, r *http.Request) {
	token := extractBearerToken(r)
	if token == "" {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil || edge == nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	id := chi.URLParam(r, "id")

	contentType := r.Header.Get("Content-Type")
	if len(contentType) >= 19 && contentType[:19] == "multipart/form-data" {
		h.handleSnapshotResult(w, r, edge.ID, id)
		return
	}
	h.handleJSONResult(w, r, edge.ID, id)
}

func (h *CaptureHandler) handleSnapshotResult(w http.ResponseWriter, r *http.Request, edgeID, id string) {
	if err := r.ParseMultipartForm(16 << 20); err != nil {
		jsonError(w, "invalid multipart form", http.StatusBadRequest)
		return
	}
	file, header, err := r.FormFile("image")
	if err != nil {
		jsonError(w, "missing image field", http.StatusBadRequest)
		return
	}
	defer file.Close()
	data, err := io.ReadAll(file)
	if err != nil {
		jsonError(w, "failed to read image", http.StatusBadRequest)
		return
	}
	ct := header.Header.Get("Content-Type")
	if ct == "" {
		ct = "image/jpeg"
	}
	if err := h.captureUC.SubmitSnapshotResult(r.Context(), id, edgeID, data, ct); err != nil {
		log.Printf("[capture] snapshot result failed: %v", err)
		jsonError(w, "failed to record snapshot", captureErrStatus(err))
		return
	}
	jsonOK(w, map[string]any{"data": map[string]string{"id": id, "status": "succeeded"}})
}

func (h *CaptureHandler) handleJSONResult(w http.ResponseWriter, r *http.Request, edgeID, id string) {
	var body struct {
		Status       string `json:"status"`
		ImageID      string `json:"image_id"`
		ErrorCode    string `json:"error_code"`
		ErrorMessage string `json:"error_message"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		jsonError(w, "bad request", http.StatusBadRequest)
		return
	}

	if body.Status == "failed" {
		if err := h.captureUC.SubmitFailure(r.Context(), id, edgeID, body.ErrorCode, body.ErrorMessage); err != nil {
			jsonError(w, "failed to record failure", captureErrStatus(err))
			return
		}
		jsonOK(w, map[string]any{"data": map[string]string{"id": id, "status": "failed"}})
		return
	}

	if body.ImageID == "" {
		jsonError(w, "image_id required", http.StatusBadRequest)
		return
	}
	if err := h.captureUC.SubmitDatasetCaptureResult(r.Context(), id, edgeID, body.ImageID); err != nil {
		log.Printf("[capture] dataset result failed: %v", err)
		jsonError(w, "failed to record capture", captureErrStatus(err))
		return
	}
	jsonOK(w, map[string]any{"data": map[string]string{"id": id, "status": "succeeded"}})
}

// ── error mapping ────────────────────────────────────────────────────────────

func captureErr(err error) error {
	switch {
	case errors.Is(err, captureuc.ErrNotFound):
		return huma.Error404NotFound("capture request not found")
	case errors.Is(err, captureuc.ErrForbidden):
		return huma.Error403Forbidden("access denied")
	case errors.Is(err, captureuc.ErrCameraDisabled), errors.Is(err, captureuc.ErrInvalidKind),
		errors.Is(err, captureuc.ErrDatasetMismatch), errors.Is(err, captureuc.ErrInvalidRtspURL):
		return huma.Error400BadRequest(err.Error())
	case errors.Is(err, captureuc.ErrDirectDisabled):
		return huma.Error503ServiceUnavailable(err.Error())
	case errors.Is(err, mediauc.ErrNotFound):
		return huma.Error404NotFound("dataset not found")
	default:
		return huma.Error500InternalServerError("server error")
	}
}

func captureErrStatus(err error) int {
	switch {
	case errors.Is(err, captureuc.ErrNotFound):
		return http.StatusNotFound
	case errors.Is(err, captureuc.ErrForbidden):
		return http.StatusForbidden
	case errors.Is(err, captureuc.ErrInvalidKind), errors.Is(err, captureuc.ErrDatasetMismatch), errors.Is(err, captureuc.ErrSnapshotTooLarge):
		return http.StatusBadRequest
	default:
		return http.StatusInternalServerError
	}
}
