package http

import (
	"ai-service/internal/domain"
	edgeuc "ai-service/internal/usecase/edge"
	livepreviewuc "ai-service/internal/usecase/livepreview"
	mediauc "ai-service/internal/usecase/media"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/middleware"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"

	"github.com/danielgtaylor/huma/v2"
	"github.com/go-chi/chi/v5"
)

// ── DTOs ─────────────────────────────────────────────────────────────────────

type CreateLiveSessionInput struct {
	ProjectKey   string `path:"project_key"`
	CameraID     string `path:"camera_id"`
	Mode         string `query:"mode" default:"raw" enum:"raw,ai,still"`
	DeploymentID string `query:"deployment_id"`
}

type liveSessionAcceptedDTO struct {
	ID        string `json:"id"`
	Status    string `json:"status"`
	ExpiresAt string `json:"expires_at"`
}

type LiveSessionAcceptedOutput struct {
	Status int
	Body   struct {
		Data liveSessionAcceptedDTO `json:"data"`
	}
}

type GetLiveSessionInput struct {
	ProjectKey string `path:"project_key"`
	ID         string `path:"id"`
}

type liveSessionStatusDTO struct {
	ID           string  `json:"id"`
	Status       string  `json:"status"`
	ErrorCode    *string `json:"error_code,omitempty"`
	ErrorMessage *string `json:"error_message,omitempty"`
}

type LiveSessionStatusOutput struct {
	Body struct {
		Data liveSessionStatusDTO `json:"data"`
	}
}

type StopLiveSessionInput struct {
	ProjectKey string `path:"project_key"`
	ID         string `path:"id"`
}

// ── Handler ──────────────────────────────────────────────────────────────────

type LivePreviewHandler struct {
	uc        *livepreviewuc.UseCase
	edgeUC    *edgeuc.UseCase
	mediaUC   *mediauc.UseCase
	projectUC *projectuc.UseCase
}

func NewLivePreviewHandler(
	api huma.API,
	router chi.Router,
	uc *livepreviewuc.UseCase,
	edgeUC *edgeuc.UseCase,
	mediaUC *mediauc.UseCase,
	projectUC *projectuc.UseCase,
) {
	h := &LivePreviewHandler{uc: uc, edgeUC: edgeUC, mediaUC: mediaUC, projectUC: projectUC}

	huma.Register(api, huma.Operation{
		OperationID:   "create-live-session",
		Method:        http.MethodPost,
		Path:          "/v1/projects/{project_key}/cameras/{camera_id}/live-sessions",
		Summary:       "Start an Edge-camera live preview session",
		Tags:          []string{"LivePreview"},
		Description:   `Starts a WebRTC live preview from the camera's owning Edge. Signaling is relayed through ai-service while media flows directly between Edge and browser. Multiple viewers may share one camera ingest, bounded by the Edge session limit.`,
		Middlewares:   huma.Middlewares{requireAuth},
		DefaultStatus: http.StatusCreated,
	}, h.createLiveSession)

	huma.Register(api, huma.Operation{
		OperationID: "get-live-session",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/live-sessions/{id}",
		Summary:     "Poll a live preview session's status",
		Tags:        []string{"LivePreview"},
		Description: `Returns {id, status, error_code?, error_message?}. status is pending|active|failed|stopped|expired.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getLiveSession)

	huma.Register(api, huma.Operation{
		OperationID: "stop-live-session",
		Method:      http.MethodDelete,
		Path:        "/v1/projects/{project_key}/live-sessions/{id}",
		Summary:     "Stop a live preview session",
		Tags:        []string{"LivePreview"},
		Description: `Idempotent — always succeeds, including on an already-ended session. Call on Stop click, camera change, dialog close, component unmount, and page navigation.`,
		Middlewares: huma.Middlewares{requireAuth},
	}, h.stopLiveSession)

	// Frame retrieval returns raw image/jpeg with custom headers, so it's a
	// raw chi route rather than huma-JSON — same rationale as
	// media_handler.go's streamImage.
	router.Get("/v1/projects/{project_key}/live-sessions/{id}/frame", h.getFrame)
	router.Get("/v1/projects/{project_key}/live-sessions/{id}/signals", h.getBrowserSignals)
	router.Post("/v1/projects/{project_key}/live-sessions/{id}/signals", h.postBrowserSignal)

	// Edge-facing: per-device bearer token, raw chi.
	router.Get("/v1/edge/live-sessions", h.pollLiveSessions)
	router.Post("/v1/edge/live-sessions/{id}/state", h.postState)
	router.Post("/v1/edge/live-sessions/{id}/frames", h.postFrame)
	router.Get("/v1/edge/live-sessions/{id}/signals", h.getEdgeSignals)
	router.Post("/v1/edge/live-sessions/{id}/signals", h.postEdgeSignal)
}

func decodeLiveSignal(w http.ResponseWriter, r *http.Request) (domain.LiveSignal, bool) {
	r.Body = http.MaxBytesReader(w, r.Body, 300<<10)
	var signal domain.LiveSignal
	if err := json.NewDecoder(r.Body).Decode(&signal); err != nil {
		jsonError(w, "invalid signaling message", http.StatusBadRequest)
		return domain.LiveSignal{}, false
	}
	return signal, true
}

func writeSignals(w http.ResponseWriter, signals []domain.LiveSignal, session *domain.LiveSession) {
	if signals == nil {
		signals = make([]domain.LiveSignal, 0)
	}
	status := ""
	if session != nil {
		status = session.Status
	}
	jsonOK(w, map[string]any{"data": map[string]any{"signals": signals, "status": status}})
}

func (h *LivePreviewHandler) browserProject(w http.ResponseWriter, r *http.Request) (*domain.Project, bool) {
	claims := middleware.ClaimsFrom(r.Context())
	if claims == nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return nil, false
	}
	caller := projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}
	p, err := h.projectUC.GetByKey(r.Context(), chi.URLParam(r, "project_key"), caller)
	if err != nil {
		jsonError(w, "project not found", http.StatusNotFound)
		return nil, false
	}
	if err := h.projectUC.Authorize(r.Context(), p.ID, caller, domain.ProjectActionRead); err != nil {
		jsonError(w, "access denied", http.StatusForbidden)
		return nil, false
	}
	return p, true
}

func (h *LivePreviewHandler) getBrowserSignals(w http.ResponseWriter, r *http.Request) {
	p, ok := h.browserProject(w, r)
	if !ok {
		return
	}
	after, _ := strconv.ParseUint(r.URL.Query().Get("after"), 10, 64)
	signals, session, err := h.uc.PollBrowserSignals(r.Context(), chi.URLParam(r, "id"), p.ID, after)
	if err != nil {
		jsonError(w, "live session error", livePreviewErrStatus(err))
		return
	}
	writeSignals(w, signals, session)
}

func (h *LivePreviewHandler) postBrowserSignal(w http.ResponseWriter, r *http.Request) {
	p, ok := h.browserProject(w, r)
	if !ok {
		return
	}
	signal, ok := decodeLiveSignal(w, r)
	if !ok {
		return
	}
	if signal.Kind == domain.LiveSignalICE {
		signal.Candidate = replaceMDNSHostCandidate(signal.Candidate, requestClientHost(r))
	}
	if err := h.uc.PushBrowserSignal(r.Context(), chi.URLParam(r, "id"), p.ID, signal); err != nil {
		jsonError(w, "failed to relay signal", livePreviewErrStatus(err))
		return
	}
	jsonOK(w, map[string]any{"data": map[string]bool{"accepted": true}})
}

// Chromium protects the browser's LAN address by publishing an mDNS name in
// host ICE candidates. The Edge cannot resolve that browser-local name after
// signaling has crossed ai-service, so replace only that address token with
// the authenticated HTTP client's IP. Ports, priorities and candidate type
// remain untouched. Non-host and already-routable candidates pass through.
func replaceMDNSHostCandidate(candidate, clientHost string) string {
	parts := strings.Fields(candidate)
	if len(parts) < 8 || parts[6] != "typ" || parts[7] != "host" ||
		!strings.HasSuffix(strings.ToLower(parts[4]), ".local") || net.ParseIP(clientHost) == nil {
		return candidate
	}
	parts[4] = clientHost
	return strings.Join(parts, " ")
}

func requestClientHost(r *http.Request) string {
	host := strings.TrimSpace(clientIP(r))
	if parsed, _, err := net.SplitHostPort(host); err == nil {
		return parsed
	}
	return strings.Trim(host, "[]")
}

func (h *LivePreviewHandler) getEdgeSignals(w http.ResponseWriter, r *http.Request) {
	edge, ok := h.authenticateEdge(w, r)
	if !ok {
		return
	}
	after, _ := strconv.ParseUint(r.URL.Query().Get("after"), 10, 64)
	signals, session, err := h.uc.PollEdgeSignals(r.Context(), chi.URLParam(r, "id"), edge.ID, after)
	if err != nil {
		jsonError(w, "live session error", livePreviewErrStatus(err))
		return
	}
	writeSignals(w, signals, session)
}

func (h *LivePreviewHandler) postEdgeSignal(w http.ResponseWriter, r *http.Request) {
	edge, ok := h.authenticateEdge(w, r)
	if !ok {
		return
	}
	signal, ok := decodeLiveSignal(w, r)
	if !ok {
		return
	}
	if err := h.uc.PushEdgeSignal(r.Context(), chi.URLParam(r, "id"), edge.ID, signal); err != nil {
		jsonError(w, "failed to relay signal", livePreviewErrStatus(err))
		return
	}
	jsonOK(w, map[string]any{"data": map[string]bool{"accepted": true}})
}

func (h *LivePreviewHandler) createLiveSession(ctx context.Context, input *CreateLiveSessionInput) (*LiveSessionAcceptedOutput, error) {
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
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionRead); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}

	s, err := h.uc.CreateWithOptions(ctx, camera, p.ID, caller.UserID, livepreviewuc.CreateOptions{
		Mode: input.Mode, DeploymentID: input.DeploymentID,
	})
	if err != nil {
		return nil, livePreviewErr(err)
	}
	// huma uses this Status field's literal value (never falls back to the
	// operation's DefaultStatus when the field is present), so it must
	// always be set explicitly or huma panics trying to WriteHeader(0).
	out := &LiveSessionAcceptedOutput{Status: http.StatusCreated}
	out.Body.Data = liveSessionAcceptedDTO{ID: s.ID, Status: s.Status, ExpiresAt: s.HardExpiresAt.Format(rfc3339)}
	return out, nil
}

const rfc3339 = "2006-01-02T15:04:05Z07:00"

func (h *LivePreviewHandler) getLiveSession(ctx context.Context, input *GetLiveSessionInput) (*LiveSessionStatusOutput, error) {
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
	s, err := h.uc.GetForBrowser(ctx, input.ID, p.ID)
	if err != nil {
		return nil, livePreviewErr(err)
	}
	out := &LiveSessionStatusOutput{}
	out.Body.Data = liveSessionStatusDTO{ID: s.ID, Status: s.Status, ErrorCode: s.ErrorCode, ErrorMessage: s.ErrorMessage}
	return out, nil
}

func (h *LivePreviewHandler) stopLiveSession(ctx context.Context, input *StopLiveSessionInput) (*struct{}, error) {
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
	if err := h.uc.Stop(ctx, input.ID, p.ID); err != nil {
		return nil, livePreviewErr(err)
	}
	return nil, nil
}

// GET /v1/projects/{project_key}/live-sessions/{id}/frame?after={sequence}
// Auth: JWT + project authorization (raw chi — binary response).
func (h *LivePreviewHandler) getFrame(w http.ResponseWriter, r *http.Request) {
	claims := middleware.ClaimsFrom(r.Context())
	if claims == nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	caller := projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}
	projectKey := chi.URLParam(r, "project_key")
	id := chi.URLParam(r, "id")

	p, err := h.projectUC.GetByKey(r.Context(), projectKey, caller)
	if err != nil {
		jsonError(w, "project not found", http.StatusNotFound)
		return
	}
	if err := h.projectUC.Authorize(r.Context(), p.ID, caller, domain.ProjectActionRead); err != nil {
		jsonError(w, "access denied", http.StatusForbidden)
		return
	}

	after, _ := strconv.ParseUint(r.URL.Query().Get("after"), 10, 64)

	frame, session, err := h.uc.GetFrame(r.Context(), id, p.ID, after)
	if err != nil {
		status := http.StatusInternalServerError
		switch {
		case errors.Is(err, livepreviewuc.ErrNotFound):
			status = http.StatusNotFound
		case errors.Is(err, livepreviewuc.ErrForbidden):
			status = http.StatusForbidden
		}
		jsonError(w, "live session error", status)
		return
	}

	w.Header().Set("Cache-Control", "no-store")

	if frame == nil {
		if session != nil && domain.LiveSessionStatusIsTerminal(session.Status) {
			w.Header().Set("X-Session-Status", session.Status)
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}

	w.Header().Set("Content-Type", "image/jpeg")
	w.Header().Set("X-Frame-Sequence", strconv.FormatUint(frame.Sequence, 10))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(frame.Data)
}

// ── Edge-facing (raw chi, per-device bearer token) ──────────────────────────

// GET /v1/edge/live-sessions
// Auth: Bearer <edge_api_token>
func (h *LivePreviewHandler) pollLiveSessions(w http.ResponseWriter, r *http.Request) {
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

	s, cfg, err := h.uc.LongPollForEdge(r.Context(), edge.ID)
	if err != nil {
		jsonError(w, "poll failed", http.StatusInternalServerError)
		return
	}
	if s == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	jsonOK(w, map[string]any{"data": map[string]any{
		"id":            s.ID,
		"camera_key":    s.CameraKey,
		"mode":          s.Mode,
		"deployment_id": s.DeploymentID,
		"max_width":     cfg.MaxWidth,
		"fps":           cfg.FPS,
		"jpeg_quality":  cfg.JPEGQuality,
	}})
}

// POST /v1/edge/live-sessions/{id}/state
// Auth: Bearer <edge_api_token>
// Body: {"status":"active|failed|stopped","error_code?","error_message?"}
func (h *LivePreviewHandler) postState(w http.ResponseWriter, r *http.Request) {
	edge, ok := h.authenticateEdge(w, r)
	if !ok {
		return
	}
	id := chi.URLParam(r, "id")

	var body struct {
		Status       string `json:"status"`
		ErrorCode    string `json:"error_code"`
		ErrorMessage string `json:"error_message"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		jsonError(w, "bad request", http.StatusBadRequest)
		return
	}
	var codePtr, msgPtr *string
	if body.ErrorCode != "" {
		codePtr = &body.ErrorCode
	}
	if body.ErrorMessage != "" {
		msgPtr = &body.ErrorMessage
	}
	if err := h.uc.SetEdgeState(r.Context(), id, edge.ID, body.Status, codePtr, msgPtr); err != nil {
		jsonError(w, "failed to record state", livePreviewErrStatus(err))
		return
	}
	jsonOK(w, map[string]any{"data": map[string]string{"id": id, "status": body.Status}})
}

// POST /v1/edge/live-sessions/{id}/frames
// Auth: Bearer <edge_api_token>
// Content-Type: image/jpeg, header X-Frame-Sequence: <uint64>, max 2 MiB body.
func (h *LivePreviewHandler) postFrame(w http.ResponseWriter, r *http.Request) {
	edge, ok := h.authenticateEdge(w, r)
	if !ok {
		return
	}
	id := chi.URLParam(r, "id")

	if ct := r.Header.Get("Content-Type"); ct != "" && ct != "image/jpeg" {
		jsonError(w, "content-type must be image/jpeg", http.StatusBadRequest)
		return
	}
	seq, err := strconv.ParseUint(r.Header.Get("X-Frame-Sequence"), 10, 64)
	if err != nil {
		jsonError(w, "missing or invalid X-Frame-Sequence header", http.StatusBadRequest)
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, 4<<20) // hard cap above the usual 2 MiB limit; usecase enforces the real limit
	data, err := io.ReadAll(r.Body)
	if err != nil {
		jsonError(w, "failed to read frame (too large?)", http.StatusRequestEntityTooLarge)
		return
	}

	if err := h.uc.PushFrame(r.Context(), id, edge.ID, seq, data, "image/jpeg"); err != nil {
		log.Printf("[live-preview] frame push failed for session %s: %v", id, err)
		jsonError(w, "failed to record frame", livePreviewErrStatus(err))
		return
	}

	// Let the Edge know promptly whether to keep streaming, without a
	// separate poll route (plan.md's "cancellation flag returned from
	// frame POST" option).
	s, getErr := h.uc.GetForEdge(r.Context(), id, edge.ID)
	continueStreaming := true
	if getErr == nil && s != nil && domain.LiveSessionStatusIsTerminal(s.Status) {
		continueStreaming = false
	}
	jsonOK(w, map[string]any{"data": map[string]any{"continue": continueStreaming}})
}

func (h *LivePreviewHandler) authenticateEdge(w http.ResponseWriter, r *http.Request) (*domain.Edge, bool) {
	token := extractBearerToken(r)
	if token == "" {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return nil, false
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil || edge == nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return nil, false
	}
	return edge, true
}

// ── error mapping ────────────────────────────────────────────────────────────

func livePreviewErr(err error) error {
	switch {
	case errors.Is(err, livepreviewuc.ErrNotFound):
		return huma.Error404NotFound("live session not found")
	case errors.Is(err, livepreviewuc.ErrForbidden):
		return huma.Error403Forbidden("access denied")
	case errors.Is(err, livepreviewuc.ErrCameraDisabled):
		return huma.Error400BadRequest(err.Error())
	case errors.Is(err, livepreviewuc.ErrAlreadyActive):
		return huma.Error409Conflict(err.Error())
	default:
		return huma.Error500InternalServerError("server error")
	}
}

func livePreviewErrStatus(err error) int {
	switch {
	case errors.Is(err, livepreviewuc.ErrNotFound):
		return http.StatusNotFound
	case errors.Is(err, livepreviewuc.ErrSessionEnded):
		return http.StatusGone
	case errors.Is(err, livepreviewuc.ErrForbidden):
		return http.StatusForbidden
	case errors.Is(err, livepreviewuc.ErrFrameTooLarge):
		return http.StatusRequestEntityTooLarge
	case errors.Is(err, livepreviewuc.ErrBadContentType):
		return http.StatusBadRequest
	case errors.Is(err, livepreviewuc.ErrBadSignal):
		return http.StatusBadRequest
	default:
		return http.StatusInternalServerError
	}
}
