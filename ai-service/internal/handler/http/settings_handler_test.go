package http

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"ai-service/internal/domain"
	quicksetupuc "ai-service/internal/usecase/quicksetup"
	settingsuc "ai-service/internal/usecase/settings"
	"ai-service/pkg/middleware"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/humatest"
)

type memSettingsRepo struct{ rows map[string]domain.Setting }

func (r *memSettingsRepo) ListSettings(context.Context) ([]domain.Setting, error) {
	out := []domain.Setting{}
	for _, row := range r.rows {
		out = append(out, row)
	}
	return out, nil
}

func (r *memSettingsRepo) UpsertSetting(_ context.Context, s domain.Setting, _ domain.SettingAudit) error {
	r.rows[s.Key] = s
	return nil
}

func (r *memSettingsRepo) DeleteSetting(_ context.Context, a domain.SettingAudit) error {
	delete(r.rows, a.Key)
	return nil
}

func settingsAPI(t *testing.T, claims *domain.TokenClaims, repo *memSettingsRepo) humatest.TestAPI {
	_, api := humatest.New(t)
	api.UseMiddleware(func(ctx huma.Context, next func(huma.Context)) {
		if claims != nil {
			ctx = huma.WithValue(ctx, middleware.ClaimsKey, claims)
		}
		next(ctx)
	})
	NewSettingsHandler(api, settingsuc.New(repo, nil, func(string) string { return "" }), quicksetupuc.New("", "", 0))
	return api
}

func TestSettingsEndpointsAreAdminOnly(t *testing.T) {
	member := &domain.TokenClaims{UserID: "u", IsAdmin: false}
	for _, tc := range []struct {
		name   string
		claims *domain.TokenClaims
		want   int
	}{
		{"unauthenticated", nil, http.StatusUnauthorized},
		{"member", member, http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			repo := &memSettingsRepo{rows: map[string]domain.Setting{}}
			api := settingsAPI(t, tc.claims, repo)
			responses := map[string]int{
				"list":  api.Get("/v1/admin/settings").Code,
				"set":   api.Put("/v1/admin/settings/logic_generator.model", map[string]any{"value": "x"}).Code,
				"clear": api.Delete("/v1/admin/settings/logic_generator.model").Code,
				"test":  api.Post("/v1/admin/settings/logic-generator/test").Code,
			}
			for name, code := range responses {
				if code != tc.want {
					t.Errorf("%s: status = %d, want %d", name, code, tc.want)
				}
			}
			if len(repo.rows) != 0 {
				t.Fatal("a caller who is not an admin changed a setting")
			}
		})
	}
}

func TestAdminSetsAndListsASettingWithoutLeakingASecret(t *testing.T) {
	admin := &domain.TokenClaims{UserID: "a", IsAdmin: true}
	repo := &memSettingsRepo{rows: map[string]domain.Setting{}}
	api := settingsAPI(t, admin, repo)

	if resp := api.Put("/v1/admin/settings/logic_generator.base_url", map[string]any{"value": "https://ant-queen.digitalx.srt/v1"}); resp.Code != http.StatusOK {
		t.Fatalf("set status = %d: %s", resp.Code, resp.Body.String())
	}
	resp := api.Get("/v1/admin/settings")
	if resp.Code != http.StatusOK || !strings.Contains(resp.Body.String(), "https://ant-queen.digitalx.srt/v1") {
		t.Fatalf("list = %d %s", resp.Code, resp.Body.String())
	}
	if resp := api.Put("/v1/admin/settings/logic_generator.base_url", map[string]any{"value": "not a url"}); resp.Code != http.StatusUnprocessableEntity {
		t.Fatalf("invalid value status = %d, want 422", resp.Code)
	}
	if resp := api.Put("/v1/admin/settings/jwt_secret", map[string]any{"value": "x"}); resp.Code != http.StatusNotFound {
		t.Fatalf("unknown key status = %d, want 404", resp.Code)
	}
	// No encryption key is configured in this fixture, so a secret cannot be saved and nothing is stored.
	resp = api.Put("/v1/admin/settings/logic_generator.api_key", map[string]any{"value": "gw_live_key_1234567890"})
	if resp.Code != http.StatusServiceUnavailable || strings.Contains(resp.Body.String(), "gw_live_key_1234567890") {
		t.Fatalf("secret without encryption key = %d %s", resp.Code, resp.Body.String())
	}
	if _, stored := repo.rows["logic_generator.api_key"]; stored {
		t.Fatal("a secret was stored without being sealed")
	}
}
