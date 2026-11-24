package http

import (
	"ai-service/internal/domain"
	authuc "ai-service/internal/usecase/auth"
	"ai-service/pkg/middleware"
	"context"
	"errors"
	"net/http"

	"github.com/danielgtaylor/huma/v2"
)

type AuthHandler struct {
	uc            *authuc.UseCase
	streamTickets *middleware.StreamTicketManager
}

func NewAuthHandler(api huma.API, uc *authuc.UseCase, streamTickets *middleware.StreamTicketManager) {
	h := &AuthHandler{uc: uc, streamTickets: streamTickets}

	huma.Register(api, huma.Operation{
		OperationID: "login",
		Method:      http.MethodPost,
		Path:        "/v1/auth/login",
		Summary:     "Login",
		Tags:        []string{"Auth"},
	}, h.login)

	huma.Register(api, huma.Operation{
		OperationID: "refresh-token",
		Method:      http.MethodPost,
		Path:        "/v1/auth/refresh",
		Summary:     "Refresh access token",
		Tags:        []string{"Auth"},
	}, h.refresh)

	huma.Register(api, huma.Operation{
		OperationID: "logout",
		Method:      http.MethodPost,
		Path:        "/v1/auth/logout",
		Summary:     "Logout",
		Tags:        []string{"Auth"},
	}, h.logout)

	huma.Register(api, huma.Operation{
		OperationID: "get-me",
		Method:      http.MethodGet,
		Path:        "/v1/auth/me",
		Summary:     "Get current user",
		Tags:        []string{"Auth"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getMe)

	huma.Register(api, huma.Operation{
		OperationID: "setup",
		Method:      http.MethodPost,
		Path:        "/v1/auth/setup",
		Summary:     "Create first system admin (one-time setup)",
		Tags:        []string{"Auth"},
	}, h.setup)

	huma.Register(api, huma.Operation{
		OperationID: "create-stream-ticket",
		Method:      http.MethodPost,
		Path:        "/v1/auth/stream-ticket",
		Summary:     "Create a short-lived, single-use WebSocket ticket",
		Tags:        []string{"Auth"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.createStreamTicket)

	// ── Departments ──────────────────────────────────────────────────────────

	huma.Register(api, huma.Operation{
		OperationID: "list-departments",
		Method:      http.MethodGet,
		Path:        "/v1/departments",
		Summary:     "List all departments",
		Tags:        []string{"Departments"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listDepartments)

	huma.Register(api, huma.Operation{
		OperationID: "create-department",
		Method:      http.MethodPost,
		Path:        "/v1/departments",
		Summary:     "Create a department (admin)",
		Tags:        []string{"Departments"},
		Middlewares: huma.Middlewares{requireAuth, requireAdmin},
	}, h.createDepartment)

	huma.Register(api, huma.Operation{
		OperationID: "delete-department",
		Method:      http.MethodDelete,
		Path:        "/v1/departments/{id}",
		Summary:     "Delete a department (admin)",
		Tags:        []string{"Departments"},
		Middlewares: huma.Middlewares{requireAuth, requireAdmin},
	}, h.deleteDepartment)

	// ── User management (admin only) ─────────────────────────────────────────

	huma.Register(api, huma.Operation{
		OperationID: "list-users",
		Method:      http.MethodGet,
		Path:        "/v1/users",
		Summary:     "List all users (admin)",
		Tags:        []string{"Users"},
		Middlewares: huma.Middlewares{requireAuth, requireAdmin},
	}, h.listUsers)

	huma.Register(api, huma.Operation{
		OperationID: "create-user",
		Method:      http.MethodPost,
		Path:        "/v1/users",
		Summary:     "Create a user (admin)",
		Tags:        []string{"Users"},
		Middlewares: huma.Middlewares{requireAuth, requireAdmin},
	}, h.createUser)

	huma.Register(api, huma.Operation{
		OperationID: "update-user",
		Method:      http.MethodPut,
		Path:        "/v1/users/{id}",
		Summary:     "Update a user (admin)",
		Tags:        []string{"Users"},
		Middlewares: huma.Middlewares{requireAuth, requireAdmin},
	}, h.updateUser)

	huma.Register(api, huma.Operation{
		OperationID: "reset-user-password",
		Method:      http.MethodPost,
		Path:        "/v1/users/{id}/reset-password",
		Summary:     "Reset a user's password (admin)",
		Tags:        []string{"Users"},
		Middlewares: huma.Middlewares{requireAuth, requireAdmin},
	}, h.resetPassword)

	huma.Register(api, huma.Operation{
		OperationID: "deactivate-user",
		Method:      http.MethodDelete,
		Path:        "/v1/users/{id}",
		Summary:     "Deactivate a user (admin)",
		Tags:        []string{"Users"},
		Middlewares: huma.Middlewares{requireAuth, requireAdmin},
	}, h.deactivateUser)
}

// ── Auth handlers ─────────────────────────────────────────────────────────────

type LoginInput struct {
	Body struct {
		EmployeeID string `json:"employee_id"`
		Password   string `json:"password"`
	}
}

type AuthTokenOutput struct {
	Body *domain.AuthToken
}

type StreamTicketInput struct {
	Body struct {
		Path string `json:"path"`
	}
}

type StreamTicketOutput struct {
	Body struct {
		Ticket    string `json:"ticket"`
		ExpiresIn int    `json:"expires_in"`
	}
}

func (h *AuthHandler) createStreamTicket(ctx context.Context, input *StreamTicketInput) (*StreamTicketOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	ticket, err := h.streamTickets.Issue(claims, input.Body.Path)
	if err != nil {
		if err == middleware.ErrInvalidStreamPath {
			return nil, huma.Error400BadRequest("invalid stream path")
		}
		return nil, huma.Error500InternalServerError("failed to create stream ticket")
	}
	out := &StreamTicketOutput{}
	out.Body.Ticket = ticket
	out.Body.ExpiresIn = 30
	return out, nil
}

func (h *AuthHandler) login(ctx context.Context, input *LoginInput) (*AuthTokenOutput, error) {
	token, err := h.uc.Login(ctx, input.Body.EmployeeID, input.Body.Password)
	if err != nil {
		if errors.Is(err, authuc.ErrPasswordLoginRestricted) {
			return nil, huma.Error403Forbidden(err.Error())
		}
		return nil, huma.Error401Unauthorized(err.Error())
	}
	return &AuthTokenOutput{Body: token}, nil
}

type RefreshInput struct {
	Body struct {
		RefreshToken string `json:"refresh_token"`
	}
}

func (h *AuthHandler) refresh(ctx context.Context, input *RefreshInput) (*AuthTokenOutput, error) {
	token, err := h.uc.RefreshToken(ctx, input.Body.RefreshToken)
	if err != nil {
		return nil, huma.Error401Unauthorized(err.Error())
	}
	return &AuthTokenOutput{Body: token}, nil
}

type LogoutInput struct {
	Body struct {
		RefreshToken string `json:"refresh_token"`
	}
}

func (h *AuthHandler) logout(ctx context.Context, input *LogoutInput) (*struct{}, error) {
	if err := h.uc.Logout(ctx, input.Body.RefreshToken); err != nil {
		return nil, huma.Error401Unauthorized(err.Error())
	}
	return nil, nil
}

type UserOutput struct {
	Body *domain.User
}

func (h *AuthHandler) getMe(ctx context.Context, _ *struct{}) (*UserOutput, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, huma.Error401Unauthorized("unauthorized")
	}
	user, err := h.uc.GetMe(ctx, claims.UserID)
	if err != nil {
		return nil, huma.Error404NotFound("user not found")
	}
	return &UserOutput{Body: user}, nil
}

type SetupInput struct {
	Body struct {
		EmployeeID string `json:"employee_id"`
		Name       string `json:"name"`
		Password   string `json:"password" minLength:"12"`
	}
}

func (h *AuthHandler) setup(ctx context.Context, input *SetupInput) (*UserOutput, error) {
	user, err := h.uc.Setup(ctx, input.Body.EmployeeID, input.Body.Name, input.Body.Password)
	if err != nil {
		if err == authuc.ErrSetupDone {
			return nil, huma.Error409Conflict("setup already completed")
		}
		return nil, huma.Error500InternalServerError("setup failed")
	}
	return &UserOutput{Body: user}, nil
}

// ── User management handlers ──────────────────────────────────────────────────

type UserListOutput struct {
	Body struct {
		Data  []domain.User `json:"data"`
		Total int           `json:"total"`
	}
}

func (h *AuthHandler) listUsers(ctx context.Context, input *struct {
	Limit  int `query:"limit"`
	Offset int `query:"offset"`
}) (*UserListOutput, error) {
	users, total, err := h.uc.ListUsers(ctx, input.Limit, input.Offset)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list users")
	}
	out := &UserListOutput{}
	out.Body.Data = users
	out.Body.Total = total
	return out, nil
}

type CreateUserInput struct {
	Body struct {
		EmployeeID string `json:"employee_id" minLength:"1"`
		Name       string `json:"name" minLength:"1"`
		Password   string `json:"password" minLength:"12"`
		IsAdmin    bool   `json:"is_system_admin"`
	}
}

func (h *AuthHandler) createUser(ctx context.Context, input *CreateUserInput) (*UserOutput, error) {
	user, err := h.uc.CreateUser(ctx, input.Body.EmployeeID, input.Body.Name, input.Body.Password, input.Body.IsAdmin)
	switch {
	case errors.Is(err, authuc.ErrPasswordTooShort):
		return nil, huma.Error422UnprocessableEntity(err.Error())
	case errors.Is(err, authuc.ErrEmployeeIDTaken):
		return nil, huma.Error409Conflict(err.Error())
	case err != nil:
		return nil, huma.Error500InternalServerError("failed to create user")
	}
	return &UserOutput{Body: user}, nil
}

type UpdateUserInput struct {
	ID   string `path:"id"`
	Body struct {
		Name    string `json:"name"`
		IsAdmin bool   `json:"is_system_admin"`
	}
}

func (h *AuthHandler) updateUser(ctx context.Context, input *UpdateUserInput) (*UserOutput, error) {
	user, err := h.uc.UpdateUser(ctx, input.ID, input.Body.Name, input.Body.IsAdmin)
	if err != nil {
		return nil, huma.Error404NotFound("user not found")
	}
	return &UserOutput{Body: user}, nil
}

type ResetPasswordInput struct {
	ID   string `path:"id"`
	Body struct {
		Password string `json:"password" minLength:"12"`
	}
}

func (h *AuthHandler) resetPassword(ctx context.Context, input *ResetPasswordInput) (*struct{}, error) {
	if err := h.uc.ResetPassword(ctx, input.ID, input.Body.Password); err != nil {
		if errors.Is(err, authuc.ErrPasswordTooShort) {
			return nil, huma.Error422UnprocessableEntity(err.Error())
		}
		return nil, huma.Error404NotFound("user not found")
	}
	return nil, nil
}

type UserIDInput struct {
	ID string `path:"id"`
}

func (h *AuthHandler) deactivateUser(ctx context.Context, input *UserIDInput) (*struct{}, error) {
	if err := h.uc.DeactivateUser(ctx, input.ID); err != nil {
		return nil, huma.Error500InternalServerError("failed to deactivate user")
	}
	return nil, nil
}

// ── Department handlers ───────────────────────────────────────────────────────

type DepartmentOutput struct {
	Body *domain.Department
}

type DepartmentListOutput struct {
	Body struct {
		Data []domain.Department `json:"data"`
	}
}

type CreateDepartmentInput struct {
	Body struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
}

type DepartmentIDInput struct {
	ID string `path:"id"`
}

func (h *AuthHandler) listDepartments(ctx context.Context, _ *struct{}) (*DepartmentListOutput, error) {
	depts, err := h.uc.ListDepartments(ctx)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list departments")
	}
	if depts == nil {
		depts = []domain.Department{}
	}
	out := &DepartmentListOutput{}
	out.Body.Data = depts
	return out, nil
}

func (h *AuthHandler) createDepartment(ctx context.Context, input *CreateDepartmentInput) (*DepartmentOutput, error) {
	d, err := h.uc.CreateDepartment(ctx, input.Body.Name, input.Body.Description)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to create department")
	}
	return &DepartmentOutput{Body: d}, nil
}

func (h *AuthHandler) deleteDepartment(ctx context.Context, input *DepartmentIDInput) (*struct{}, error) {
	if err := h.uc.DeleteDepartment(ctx, input.ID); err != nil {
		if err.Error() == "department not found" {
			return nil, huma.Error404NotFound("department not found")
		}
		return nil, huma.Error500InternalServerError("failed to delete department")
	}
	return nil, nil
}

// requireAdmin — Huma middleware that checks IsAdmin claim.
func requireAdmin(ctx huma.Context, next func(huma.Context)) {
	claims := middleware.ClaimsFrom(ctx.Context())
	if claims == nil || !claims.IsAdmin {
		ctx.SetStatus(http.StatusForbidden)
		return
	}
	next(ctx)
}
