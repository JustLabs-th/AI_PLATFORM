package http

import (
	"context"
	"errors"
	"log"
	"net/http"

	"ai-service/internal/domain"
	"ai-service/internal/usecase/hostmetrics"
	"ai-service/pkg/middleware"

	"github.com/danielgtaylor/huma/v2"
)

type HostListOutput struct {
	Body struct {
		Data []domain.HostMetrics `json:"data"`
	}
}

type HostHandler struct{ uc *hostmetrics.UseCase }

func NewHostHandler(api huma.API, uc *hostmetrics.UseCase) {
	h := &HostHandler{uc: uc}
	huma.Register(api, huma.Operation{
		OperationID: "admin-list-hosts",
		Method:      http.MethodGet,
		Path:        "/v1/admin/hosts",
		Summary:     "List platform host metrics (admin)",
		Tags:        []string{"Admin"},
		Description: "CPU, memory, disk and uptime of the hypervisor node and every VM, read from Proxmox VE with a read-only token configured on the server. VM disk usage comes from the QEMU guest agent and is omitted when the agent does not answer. Cached for 15 s. 503 when no source is configured. System admins only.",
		Middlewares: huma.Middlewares{requireAuth},
	}, h.list)
}

func (h *HostHandler) list(ctx context.Context, _ *struct{}) (*HostListOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	if !claims.IsAdmin {
		return nil, huma.Error403Forbidden("admin only")
	}
	hosts, err := h.uc.List(ctx)
	if errors.Is(err, hostmetrics.ErrNotConfigured) {
		return nil, huma.Error503ServiceUnavailable("host metrics are not configured")
	}
	if err != nil {
		log.Printf("host metrics: %v", err)
		return nil, huma.Error502BadGateway("host metrics source unavailable")
	}
	out := &HostListOutput{}
	out.Body.Data = hosts
	return out, nil
}
