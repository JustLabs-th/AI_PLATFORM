package http

import (
	"context"
	"errors"
	"log"
	"net/http"

	quicksetupuc "ai-service/internal/usecase/quicksetup"
	settingsuc "ai-service/internal/usecase/settings"
	"ai-service/pkg/middleware"

	"github.com/danielgtaylor/huma/v2"
)

type SettingsListOutput struct {
	Body struct {
		Data []settingsuc.View `json:"data"`
	}
}

type SettingOutput struct {
	Body struct {
		Data settingsuc.View `json:"data"`
	}
}

type SettingKeyInput struct {
	Key string `path:"key"`
}

type SetSettingInput struct {
	Key  string `path:"key"`
	Body struct {
		Value string `json:"value" maxLength:"600"`
	}
}

type ConnectionOutput struct {
	Body struct {
		Data quicksetupuc.ConnectionResult `json:"data"`
	}
}

type SettingsHandler struct {
	uc         *settingsuc.UseCase
	quicksetup *quicksetupuc.UseCase
}

// NewSettingsHandler registers the admin Settings API. Every operation is for system administrators
// only and is authorized here on the backend; hiding the page is not authorization.
func NewSettingsHandler(api huma.API, uc *settingsuc.UseCase, quicksetup *quicksetupuc.UseCase) {
	h := &SettingsHandler{uc: uc, quicksetup: quicksetup}
	huma.Register(api, huma.Operation{
		OperationID: "admin-list-settings", Method: http.MethodGet, Path: "/v1/admin/settings",
		Summary: "List platform settings (admin)", Tags: []string{"Admin"},
		Description: "Every setting an administrator can edit, with its effective value and where it comes from (database, environment or default). A secret's value is never returned, only whether it is set. System admins only.",
		Middlewares: huma.Middlewares{requireAuth},
	}, h.list)
	huma.Register(api, huma.Operation{
		OperationID: "admin-set-setting", Method: http.MethodPut, Path: "/v1/admin/settings/{key}",
		Summary: "Set a platform setting (admin)", Tags: []string{"Admin"},
		Description: "Stores the value; a secret is encrypted before it is stored and cannot be read back. Recorded in the settings audit trail. 503 when a secret is set but SETTINGS_ENCRYPTION_KEY is not configured. System admins only.",
		Middlewares: huma.Middlewares{requireAuth},
	}, h.set)
	huma.Register(api, huma.Operation{
		OperationID: "admin-clear-setting", Method: http.MethodDelete, Path: "/v1/admin/settings/{key}",
		Summary: "Clear a platform setting (admin)", Tags: []string{"Admin"},
		Description: "Removes the stored value so the environment variable or default applies again. System admins only.",
		Middlewares: huma.Middlewares{requireAuth},
	}, h.clear)
	huma.Register(api, huma.Operation{
		OperationID: "admin-test-logic-generator", Method: http.MethodPost, Path: "/v1/admin/settings/logic-generator/test",
		Summary: "Test the logic generator connection (admin)", Tags: []string{"Admin"},
		Description: "Asks the configured generation server for its model list with the configured key and reports whether it was accepted. Never returns the server's response or the key. System admins only.",
		Middlewares: huma.Middlewares{requireAuth},
	}, h.testConnection)
}

func settingsActor(ctx context.Context) (string, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return "", huma.Error401Unauthorized("unauthorized")
	}
	if !claims.IsAdmin {
		return "", huma.Error403Forbidden("admin only")
	}
	return claims.UserID, nil
}

func settingsErr(err error) error {
	switch {
	case errors.Is(err, settingsuc.ErrUnknownSetting):
		return huma.Error404NotFound("unknown setting")
	case errors.Is(err, settingsuc.ErrInvalidValue):
		return huma.Error422UnprocessableEntity(err.Error())
	case errors.Is(err, settingsuc.ErrSecretsDisabled):
		return huma.Error503ServiceUnavailable(err.Error())
	default:
		log.Printf("settings: %v", err)
		return huma.Error500InternalServerError("settings are unavailable")
	}
}

func (h *SettingsHandler) list(ctx context.Context, _ *struct{}) (*SettingsListOutput, error) {
	if _, err := settingsActor(ctx); err != nil {
		return nil, err
	}
	views, err := h.uc.List(ctx)
	if err != nil {
		return nil, settingsErr(err)
	}
	out := &SettingsListOutput{}
	out.Body.Data = views
	return out, nil
}

func (h *SettingsHandler) set(ctx context.Context, input *SetSettingInput) (*SettingOutput, error) {
	actor, err := settingsActor(ctx)
	if err != nil {
		return nil, err
	}
	view, err := h.uc.Set(ctx, actor, input.Key, input.Body.Value)
	if err != nil {
		return nil, settingsErr(err)
	}
	out := &SettingOutput{}
	out.Body.Data = view
	return out, nil
}

func (h *SettingsHandler) clear(ctx context.Context, input *SettingKeyInput) (*SettingOutput, error) {
	actor, err := settingsActor(ctx)
	if err != nil {
		return nil, err
	}
	view, err := h.uc.Clear(ctx, actor, input.Key)
	if err != nil {
		return nil, settingsErr(err)
	}
	out := &SettingOutput{}
	out.Body.Data = view
	return out, nil
}

func (h *SettingsHandler) testConnection(ctx context.Context, _ *struct{}) (*ConnectionOutput, error) {
	if _, err := settingsActor(ctx); err != nil {
		return nil, err
	}
	out := &ConnectionOutput{}
	out.Body.Data = h.quicksetup.CheckConnection(ctx)
	return out, nil
}
