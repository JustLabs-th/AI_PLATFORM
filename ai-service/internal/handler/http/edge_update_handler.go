package http

import (
	"context"
	"errors"
	"net/http"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
	updateuc "ai-service/internal/usecase/edgeupdate"
	"ai-service/pkg/edgebundle"
	"ai-service/pkg/middleware"
	"github.com/danielgtaylor/huma/v2"
	"github.com/go-chi/chi/v5"
)

type EdgeReleasesOutput struct {
	Body struct {
		Data []domain.EdgeRelease `json:"data"`
	}
}
type EdgeUpdateOverviewInput struct {
	EdgeKey string `path:"edge_key"`
}
type EdgeUpdateOverviewOutput struct {
	Body struct {
		Data *updateuc.Overview `json:"data"`
	}
}
type EdgeUpdatePolicyInput struct {
	EdgeKey string `path:"edge_key"`
	Body    struct {
		Mode string `json:"mode" enum:"manual,auto_idle"`
	}
}
type EdgeUpdateRequestInput struct {
	EdgeKey string `path:"edge_key"`
	Body    struct {
		ReleaseID      string `json:"release_id" format:"uuid"`
		AllowDowngrade bool   `json:"allow_downgrade"`
	}
}
type EdgeUpdateRequestOutput struct {
	Body struct {
		Data *domain.EdgeUpdateJob `json:"data"`
	}
}

func updateError(err error) error {
	switch {
	case errors.Is(err, updateuc.ErrForbidden):
		return huma.Error403Forbidden("system administrator required")
	case errors.Is(err, updateuc.ErrDisabled):
		return huma.Error503ServiceUnavailable("release verification key is not configured")
	case errors.Is(err, updateuc.ErrInvalid):
		return huma.Error400BadRequest("invalid signed release or request")
	case errors.Is(err, updateuc.ErrVersion):
		return huma.Error409Conflict("incompatible release, current version, or downgrade not permitted")
	case errors.Is(err, updateuc.ErrNotReady):
		return huma.Error409Conflict("device requires signed-updater bootstrap")
	case errors.Is(err, updateuc.ErrNotFound):
		return huma.Error404NotFound("edge or release not found")
	case errors.Is(err, repository.ErrConflict):
		return huma.Error409Conflict("release already exists or an update is already active")
	default:
		return huma.Error500InternalServerError("edge update operation failed")
	}
}

func updateCaller(ctx context.Context) (updateuc.Caller, error) {
	claims, err := adminClaims(ctx)
	if err != nil {
		return updateuc.Caller{}, err
	}
	return updateuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}, nil
}

func NewEdgeUpdateHandler(api huma.API, router chi.Router, uc *updateuc.UseCase) {
	huma.Register(api, huma.Operation{OperationID: "list-edge-releases", Method: http.MethodGet,
		Path: "/v1/admin/edge-releases", Tags: []string{"Admin"}, Middlewares: huma.Middlewares{requireAuth, requireAdmin}},
		func(ctx context.Context, _ *struct{}) (*EdgeReleasesOutput, error) {
			caller, err := updateCaller(ctx)
			if err != nil {
				return nil, err
			}
			rows, err := uc.Releases(ctx, caller)
			if err != nil {
				return nil, updateError(err)
			}
			out := &EdgeReleasesOutput{}
			out.Body.Data = rows
			return out, nil
		})
	huma.Register(api, huma.Operation{OperationID: "get-edge-updates", Method: http.MethodGet,
		Path: "/v1/admin/edges/{edge_key}/updates", Tags: []string{"Admin"}, Middlewares: huma.Middlewares{requireAuth, requireAdmin}},
		func(ctx context.Context, input *EdgeUpdateOverviewInput) (*EdgeUpdateOverviewOutput, error) {
			caller, err := updateCaller(ctx)
			if err != nil {
				return nil, err
			}
			value, err := uc.Overview(ctx, caller, input.EdgeKey)
			if err != nil {
				return nil, updateError(err)
			}
			out := &EdgeUpdateOverviewOutput{}
			out.Body.Data = value
			return out, nil
		})
	huma.Register(api, huma.Operation{OperationID: "set-edge-update-policy", Method: http.MethodPut,
		Path: "/v1/admin/edges/{edge_key}/update-policy", Tags: []string{"Admin"}, Middlewares: huma.Middlewares{requireAuth, requireAdmin}},
		func(ctx context.Context, input *EdgeUpdatePolicyInput) (*EdgeUpdateOverviewOutput, error) {
			caller, err := updateCaller(ctx)
			if err != nil {
				return nil, err
			}
			if err := uc.SetPolicy(ctx, caller, input.EdgeKey, input.Body.Mode); err != nil {
				return nil, updateError(err)
			}
			value, err := uc.Overview(ctx, caller, input.EdgeKey)
			if err != nil {
				return nil, updateError(err)
			}
			out := &EdgeUpdateOverviewOutput{}
			out.Body.Data = value
			return out, nil
		})
	huma.Register(api, huma.Operation{OperationID: "request-edge-update", Method: http.MethodPost,
		Path: "/v1/admin/edges/{edge_key}/updates", Tags: []string{"Admin"}, Middlewares: huma.Middlewares{requireAuth, requireAdmin}},
		func(ctx context.Context, input *EdgeUpdateRequestInput) (*EdgeUpdateRequestOutput, error) {
			caller, err := updateCaller(ctx)
			if err != nil {
				return nil, err
			}
			job, err := uc.Request(ctx, caller, input.EdgeKey, input.Body.ReleaseID, input.Body.AllowDowngrade)
			if err != nil {
				return nil, updateError(err)
			}
			out := &EdgeUpdateRequestOutput{}
			out.Body.Data = job
			return out, nil
		})
	// Authorization happens before multipart parsing or temporary-file allocation.
	router.Post("/v1/admin/edge-releases", func(w http.ResponseWriter, r *http.Request) {
		claims := middleware.ClaimsFrom(r.Context())
		if claims == nil {
			jsonError(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		if !claims.IsAdmin {
			jsonError(w, "system administrator required", http.StatusForbidden)
			return
		}
		caller, err := updateCaller(r.Context())
		if err != nil {
			jsonError(w, "system administrator required", http.StatusForbidden)
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, edgebundle.MaxArchive+(1<<20))
		if err = r.ParseMultipartForm(1 << 20); err != nil {
			jsonError(w, "invalid or oversized release upload", http.StatusBadRequest)
			return
		}
		defer r.MultipartForm.RemoveAll()
		if len(r.MultipartForm.File) != 1 || len(r.MultipartForm.File["bundle"]) != 1 || len(r.MultipartForm.Value) != 1 || len(r.MultipartForm.Value["signature"]) != 1 || len(r.FormValue("signature")) > 512 {
			jsonError(w, "bundle and signature are required", http.StatusBadRequest)
			return
		}
		file, err := r.MultipartForm.File["bundle"][0].Open()
		if err != nil {
			jsonError(w, "cannot read bundle", http.StatusBadRequest)
			return
		}
		defer file.Close()
		release, err := uc.Publish(r.Context(), caller, file, r.FormValue("signature"))
		if err != nil {
			e := updateError(err)
			status := http.StatusInternalServerError
			var se huma.StatusError
			if errors.As(e, &se) {
				status = se.GetStatus()
			}
			jsonError(w, e.Error(), status)
			return
		}
		jsonOK(w, map[string]any{"data": release})
	})
}
