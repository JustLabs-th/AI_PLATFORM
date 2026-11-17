package http

import (
	"ai-service/internal/domain"
	edgeuc "ai-service/internal/usecase/edge"
	updateuc "ai-service/internal/usecase/edgeupdate"
	mediauc "ai-service/internal/usecase/media"
	modeluc "ai-service/internal/usecase/model"
	projectuc "ai-service/internal/usecase/project"
	"ai-service/pkg/storage"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"os"
	"strings"

	"github.com/go-chi/chi/v5"
)

var edgeServiceToken = os.Getenv("SERVICE_TOKEN")

type EdgeHandler struct {
	updateUC  *updateuc.UseCase
	edgeUC    *edgeuc.UseCase
	modelUC   *modeluc.UseCase
	mediaUC   *mediauc.UseCase
	projectUC *projectuc.UseCase
	storage   *storage.S3
	bucket    string
}

func NewEdgeHandler(router chi.Router, edgeUC *edgeuc.UseCase, modelUC *modeluc.UseCase, mediaUC *mediauc.UseCase, projectUC *projectuc.UseCase, s3 *storage.S3, bucket string, updates ...*updateuc.UseCase) {
	h := &EdgeHandler{edgeUC: edgeUC, modelUC: modelUC, mediaUC: mediaUC, projectUC: projectUC, storage: s3, bucket: bucket}
	if len(updates) > 0 {
		h.updateUC = updates[0]
	}
	// Edge registration is intentionally admin-driven through /v1/admin/edges.
	// Physical devices receive the one-time token issued by that workflow and
	// cannot claim inventory or project ownership themselves.
	router.Post("/v1/edge/heartbeat", h.heartbeat)
	router.Get("/v1/edge/datasets", h.getDatasets)
	router.Post("/v1/edge/datasets/{datasetId}/images/upload", h.uploadImage)
}

// POST /v1/edge/register
// Auth: Bearer <SERVICE_TOKEN>
// Body: { project_key, edge_key, name, device_type }
// Returns: { token, data: Edge }
//
// This is the edge device's *own* self-registration path — a physical
// device calls this itself on first boot, authenticating with the
// system-wide SERVICE_TOKEN (not a per-edge token, since it doesn't have one
// yet). Distinct from dashboard_handler.go's register-edge, which is the
// JWT-authenticated version a human triggers from the web UI's Edge tab.
// Both ultimately call the same edgeUC.RegisterWithKey, so behave
// identically once past the auth check — this route exists so a device can
// bootstrap itself without a human having pre-registered it first, as long
// as it already knows which project_key/edge_key to claim.
//
// Like the UI-driven registration, the returned token is shown exactly once
// in plaintext here; the device is expected to persist it locally and send
// it as the Bearer token on every subsequent heartbeat call.
func (h *EdgeHandler) register(w http.ResponseWriter, r *http.Request) {
	if !requireEdgeServiceAuth(w, r) {
		return
	}
	var body struct {
		ProjectKey string `json:"project_key"`
		EdgeKey    string `json:"edge_key"`
		Name       string `json:"name"`
		DeviceType string `json:"device_type"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		jsonError(w, "bad request", http.StatusBadRequest)
		return
	}
	if body.ProjectKey == "" || body.EdgeKey == "" || body.Name == "" {
		jsonError(w, "project_key, edge_key, name required", http.StatusBadRequest)
		return
	}
	if body.DeviceType == "" {
		body.DeviceType = domain.DeviceTypeComputerRuntime
	}

	// resolve project UUID from project_key
	caller := projectuc.Caller{IsAdmin: true} // service-token caller has admin rights
	proj, err := h.projectUC.GetByKey(r.Context(), body.ProjectKey, caller)
	if err != nil || proj == nil {
		jsonError(w, "project not found", http.StatusNotFound)
		return
	}

	edge, token, err := h.edgeUC.RegisterWithKey(r.Context(), proj.ID, body.EdgeKey, body.Name, body.DeviceType)
	if err != nil {
		log.Printf("[edge] register error: %v", err)
		jsonError(w, "failed to register edge", http.StatusInternalServerError)
		return
	}
	jsonOK(w, map[string]any{"token": token, "data": edge})
}

// POST /v1/edge/heartbeat
// Auth: Bearer <edge_api_token>
// Body: HeartbeatPayload
// Returns: { ok: true, model?: ModelDownloadInfo }
//
// A running edge device calls this periodically (analogous to a training
// worker's heartbeat, but authenticated with that specific edge's own
// per-device token — hashed and compared server-side, the plaintext token is
// never stored) to report it's alive, along with whatever's in
// domain.HeartbeatPayload (camera statuses, etc.). This is also the
// mechanism an edge device uses to discover a newer model: the response
// includes a presigned download URL for the project's latest model version
// whenever one exists with a stored weight file, so a device can pull
// updates just by heartbeating regularly rather than needing a separate
// push/notification channel. The download URL expires after 24h — a device
// that misses the window just gets a fresh one on its next heartbeat.
func (h *EdgeHandler) heartbeat(w http.ResponseWriter, r *http.Request) {
	token := extractBearerToken(r)
	if token == "" {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	hash := hashEdgeToken(token)

	var payload domain.HeartbeatPayload
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		jsonError(w, "bad request", http.StatusBadRequest)
		return
	}

	ip := clientIP(r)
	edge, err := h.edgeUC.Heartbeat(r.Context(), hash, ip, payload)
	if err != nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	type response struct {
		OK          bool                      `json:"ok"`
		Model       *domain.ModelDownloadInfo `json:"model,omitempty"`
		AgentUpdate *domain.EdgeUpdateOffer   `json:"agent_update,omitempty"`
	}
	resp := response{OK: true}
	if h.updateUC != nil {
		offer, updateErr := h.updateUC.Offer(r.Context(), edge, payload)
		if updateErr != nil {
			log.Print("[edge-update] update delivery unavailable")
		} else {
			resp.AgentUpdate = offer
		}
	}

	jsonOK(w, resp)
}

// ── helpers ──────────────────────────────────────────────────────────────────

func requireEdgeServiceAuth(w http.ResponseWriter, r *http.Request) bool {
	token := extractBearerToken(r)
	if token == "" || edgeServiceToken == "" || token != edgeServiceToken {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return false
	}
	return true
}

func extractBearerToken(r *http.Request) string {
	return strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
}

func hashEdgeToken(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

func clientIP(r *http.Request) string {
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		return strings.Split(xff, ",")[0]
	}
	return r.RemoteAddr
}

func jsonOK(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func jsonError(w http.ResponseWriter, msg string, code int) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

// GET /v1/edge/datasets
// Auth: Bearer <edge_api_token>
// Returns: []mediauc.DatasetWithCount
func (h *EdgeHandler) getDatasets(w http.ResponseWriter, r *http.Request) {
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

	projectID := edge.AssignedProjectID()
	if projectID == "" {
		jsonError(w, "edge is not assigned to a project", http.StatusForbidden)
		return
	}
	datasets, err := h.mediaUC.ListDatasets(r.Context(), projectID)
	if err != nil {
		jsonError(w, "failed to list datasets", http.StatusInternalServerError)
		return
	}
	jsonOK(w, map[string]any{"data": datasets})
}

// POST /v1/edge/datasets/{datasetId}/images/upload
// Auth: Bearer <edge_api_token>
// Body: multipart/form-data with file "image"
func (h *EdgeHandler) uploadImage(w http.ResponseWriter, r *http.Request) {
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

	datasetID := chi.URLParam(r, "datasetId")
	dataset, err := h.mediaUC.GetDataset(r.Context(), datasetID)
	if err != nil {
		jsonError(w, "dataset not found", http.StatusNotFound)
		return
	}

	// Verify the dataset belongs to the Edge device's project
	if dataset.ProjectID != edge.AssignedProjectID() {
		jsonError(w, "access denied", http.StatusForbidden)
		return
	}

	cleanup, ok := parseLimitedMultipart(w, r, maxImageUploadBytes)
	if !ok {
		return
	}
	defer cleanup()
	file, header, err := r.FormFile("image")
	if err != nil {
		jsonError(w, "missing image field", http.StatusBadRequest)
		return
	}
	defer file.Close()

	contentType := header.Header.Get("Content-Type")
	if contentType == "" {
		contentType = "image/jpeg" // default fallback
	}

	img, err := h.mediaUC.UploadImage(r.Context(), datasetID, header.Filename, contentType, header.Size, file)
	if err != nil {
		log.Printf("[edge] image upload failed: %v", err)
		jsonError(w, "upload failed", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(w).Encode(map[string]any{"data": img})
}
