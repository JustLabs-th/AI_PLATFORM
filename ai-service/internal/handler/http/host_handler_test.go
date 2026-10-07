package http

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"

	"ai-service/internal/domain"
	"ai-service/internal/usecase/hostmetrics"
	"ai-service/pkg/middleware"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/humatest"
)

type stubHostRepo struct{ err error }

func (s stubHostRepo) ListHosts(context.Context) ([]domain.HostMetrics, error) {
	if s.err != nil {
		return nil, s.err
	}
	return []domain.HostMetrics{{Kind: domain.HostKindVM, VMID: 100, Name: "jm-core-01", Status: "stopped"}}, nil
}

func (stubHostRepo) GuestIPv4s(context.Context, string, int) ([]string, error) {
	return nil, errors.New("unused")
}

func (stubHostRepo) GuestRootDisk(context.Context, string, int) (*domain.DiskUsage, error) {
	return nil, errors.New("unused")
}

func hostAPI(t *testing.T, claims *domain.TokenClaims, uc *hostmetrics.UseCase) humatest.TestAPI {
	_, api := humatest.New(t)
	api.UseMiddleware(func(ctx huma.Context, next func(huma.Context)) {
		if claims != nil {
			ctx = huma.WithValue(ctx, middleware.ClaimsKey, claims)
		}
		next(ctx)
	})
	NewHostHandler(api, uc)
	return api
}

func TestAdminListHostsAuthorization(t *testing.T) {
	configured := hostmetrics.New(stubHostRepo{}, nil)
	cases := []struct {
		name   string
		claims *domain.TokenClaims
		uc     *hostmetrics.UseCase
		want   int
	}{
		{"unauthenticated", nil, configured, http.StatusUnauthorized},
		{"member", &domain.TokenClaims{UserID: "u", IsAdmin: false}, configured, http.StatusForbidden},
		{"admin", &domain.TokenClaims{UserID: "a", IsAdmin: true}, configured, http.StatusOK},
		{"admin, not configured", &domain.TokenClaims{UserID: "a", IsAdmin: true}, hostmetrics.New(nil, nil), http.StatusServiceUnavailable},
		{"admin, source down", &domain.TokenClaims{UserID: "a", IsAdmin: true}, hostmetrics.New(stubHostRepo{err: errors.New("proxmox: HTTP 401")}, nil), http.StatusBadGateway},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp := hostAPI(t, tc.claims, tc.uc).Get("/v1/admin/hosts")
			if resp.Code != tc.want {
				t.Fatalf("status = %d, want %d: %s", resp.Code, tc.want, resp.Body.String())
			}
			if tc.want == http.StatusOK && !strings.Contains(resp.Body.String(), `"name":"jm-core-01"`) {
				t.Fatalf("body = %s", resp.Body.String())
			}
			if strings.Contains(resp.Body.String(), "HTTP 401") {
				t.Fatal("upstream error detail leaked to the client")
			}
		})
	}
}
