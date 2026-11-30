package http

import (
	"net/http/httptest"
	"strings"
	"testing"

	"ai-service/internal/domain"
	"ai-service/pkg/jwt"
	"ai-service/pkg/middleware"
	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
	"github.com/go-chi/chi/v5"
)

func TestEdgeUpdateRoutesRequireSystemAdministrator(t *testing.T) {
	manager := jwt.NewManager("test-only-update-auth")
	router := chi.NewRouter()
	router.Use(middleware.Auth(manager, nil))
	api := humachi.New(router, huma.DefaultConfig("test", "test"))
	// A nil usecase makes accidental traversal past authorization fail loudly.
	NewEdgeUpdateHandler(api, router, nil)
	for _, test := range []struct {
		name   string
		claims *domain.TokenClaims
		want   int
	}{
		{"anonymous", nil, 401},
		{"project-admin", &domain.TokenClaims{UserID: "project-admin", IsAdmin: false}, 403},
	} {
		for _, route := range []struct{ method, path, body string }{
			{"GET", "/v1/admin/edge-releases", ""},
			{"GET", "/v1/admin/edges/test/updates", ""},
			{"PUT", "/v1/admin/edges/test/update-policy", `{"mode":"auto_idle"}`},
			{"POST", "/v1/admin/edges/test/updates", `{"release_id":"11111111-2222-4333-8444-555555555555"}`},
			{"POST", "/v1/admin/edge-releases", "malformed multipart must not be parsed"},
		} {
			t.Run(test.name+route.method+route.path, func(t *testing.T) {
				req := httptest.NewRequest(route.method, route.path, strings.NewReader(route.body))
				req.Header.Set("Content-Type", "application/json")
				if test.claims != nil {
					token, err := manager.GenerateAccessToken(*test.claims)
					if err != nil {
						t.Fatal(err)
					}
					req.Header.Set("Authorization", "Bearer "+token)
				}
				recorder := httptest.NewRecorder()
				router.ServeHTTP(recorder, req)
				if recorder.Code != test.want {
					t.Fatalf("got %d, want %d", recorder.Code, test.want)
				}
			})
		}
	}
}

func TestRenameEdgeRouteRequiresSystemAdministrator(t *testing.T) {
	manager := jwt.NewManager("test-only-rename-auth")
	router := chi.NewRouter()
	router.Use(middleware.Auth(manager, nil))
	api := humachi.New(router, huma.DefaultConfig("test", "test"))
	// Nil usecases make any traversal past authorization fail loudly (nil pointer panic).
	NewDashboardHandler(api, nil, nil)
	for _, test := range []struct {
		name   string
		claims *domain.TokenClaims
		want   int
	}{
		{"anonymous", nil, 401},
		{"project-member", &domain.TokenClaims{UserID: "member", IsAdmin: false}, 403},
	} {
		t.Run(test.name, func(t *testing.T) {
			req := httptest.NewRequest("PATCH", "/v1/admin/edges/factory-edge", strings.NewReader(`{"name":"Renamed"}`))
			req.Header.Set("Content-Type", "application/json")
			if test.claims != nil {
				token, err := manager.GenerateAccessToken(*test.claims)
				if err != nil {
					t.Fatal(err)
				}
				req.Header.Set("Authorization", "Bearer "+token)
			}
			recorder := httptest.NewRecorder()
			router.ServeHTTP(recorder, req)
			if recorder.Code != test.want {
				t.Fatalf("got %d, want %d", recorder.Code, test.want)
			}
		})
	}
}
