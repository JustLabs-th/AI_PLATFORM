package http

import (
	"context"
	"strings"
	"testing"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
	authuc "ai-service/internal/usecase/auth"
	"ai-service/pkg/jwt"

	"github.com/danielgtaylor/huma/v2/humatest"
	"golang.org/x/crypto/bcrypt"
)

type loginRepo struct {
	repository.AuthRepository
	user *domain.User
}

func (r loginRepo) GetUserByEmployeeID(context.Context, string) (*domain.User, error) {
	return r.user, nil
}
func (r loginRepo) ResetLoginFailures(context.Context, string) error            { return nil }
func (r loginRepo) RecordLoginFailure(context.Context, string) error            { return nil }
func (r loginRepo) SaveRefreshToken(context.Context, string, string, int) error { return nil }

func TestPasswordLoginRestrictionIsA403NotA401(t *testing.T) {
	hash, _ := bcrypt.GenerateFromPassword([]byte("correct-horse-battery"), bcrypt.MinCost)
	member := &domain.User{ID: "u1", EmployeeID: "015298", PasswordHash: string(hash), IsActive: true}
	uc := authuc.New(loginRepo{user: member}, nil, jwt.NewManager(strings.Repeat("test-only-jwt-secret-", 3)))
	uc.SetPasswordLoginMode(authuc.PasswordLoginAdmins)
	_, api := humatest.New(t)
	NewAuthHandler(api, uc, nil)

	// Correct password, wrong kind of account: 403 so the login page can say "use SSO".
	resp := api.Post("/v1/auth/login", map[string]string{"employee_id": "015298", "password": "correct-horse-battery"})
	if resp.Code != 403 || strings.Contains(resp.Body.String(), "access_token") {
		t.Fatalf("status %d body %s", resp.Code, resp.Body.String())
	}
	// A wrong password is still an ordinary 401 and reveals nothing about the restriction.
	resp = api.Post("/v1/auth/login", map[string]string{"employee_id": "015298", "password": "wrong-password-123"})
	if resp.Code != 401 || strings.Contains(strings.ToLower(resp.Body.String()), "administrator") {
		t.Fatalf("status %d body %s", resp.Code, resp.Body.String())
	}
	// Admins keep their break-glass path.
	member.IsAdmin = true
	resp = api.Post("/v1/auth/login", map[string]string{"employee_id": "015298", "password": "correct-horse-battery"})
	if resp.Code != 200 || !strings.Contains(resp.Body.String(), "access_token") {
		t.Fatalf("admin status %d body %s", resp.Code, resp.Body.String())
	}
}
