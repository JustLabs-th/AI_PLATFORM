package auth

import (
	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"ai-service/pkg/jwt"
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"strings"
	"time"

	"golang.org/x/crypto/bcrypt"
)

var (
	ErrInvalidCredentials = errors.New("invalid credentials")
	ErrUserNotFound       = errors.New("user not found")
	ErrUserInactive       = errors.New("account is inactive")
	ErrSetupDone          = errors.New("setup already completed")
	ErrPasswordTooShort   = errors.New("password must be at least 12 characters")
	ErrEmployeeIDTaken    = errors.New("employee ID already exists")
)

var ErrDeptNotFound = errors.New("department not found")

type UseCase struct {
	repo     repository.AuthRepository
	deptRepo repository.DepartmentRepository
	jwt      *jwt.Manager

	passwordMode PasswordLoginMode
}

func New(repo repository.AuthRepository, deptRepo repository.DepartmentRepository, jwtManager *jwt.Manager) *UseCase {
	return &UseCase{repo: repo, deptRepo: deptRepo, jwt: jwtManager}
}

// ── Department methods ────────────────────────────────────────────────────────

func (uc *UseCase) CreateDepartment(ctx context.Context, name, description string) (*domain.Department, error) {
	d := &domain.Department{Name: name, Description: description}
	if err := uc.deptRepo.Create(ctx, d); err != nil {
		return nil, err
	}
	return d, nil
}

func (uc *UseCase) ListDepartments(ctx context.Context) ([]domain.Department, error) {
	return uc.deptRepo.List(ctx)
}

func (uc *UseCase) DeleteDepartment(ctx context.Context, id string) error {
	d, err := uc.deptRepo.GetByID(ctx, id)
	if err != nil {
		return err
	}
	if d == nil {
		return ErrDeptNotFound
	}
	return uc.deptRepo.Delete(ctx, id)
}

func (uc *UseCase) Login(ctx context.Context, employeeID, password string) (*domain.AuthToken, error) {
	user, err := uc.repo.GetUserByEmployeeID(ctx, employeeID)
	if err != nil {
		return nil, ErrInvalidCredentials
	}
	if user == nil {
		return nil, ErrInvalidCredentials
	}
	if user.LockedUntil != nil && user.LockedUntil.After(time.Now()) {
		return nil, ErrInvalidCredentials
	}
	if !user.IsActive {
		return nil, ErrUserInactive
	}
	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(password)); err != nil {
		if recordErr := uc.repo.RecordLoginFailure(ctx, user.ID); recordErr != nil {
			return nil, fmt.Errorf("record login failure: %w", recordErr)
		}
		return nil, ErrInvalidCredentials
	}
	if uc.PasswordLoginMode() == PasswordLoginAdmins && !user.IsAdmin {
		return nil, ErrPasswordLoginRestricted
	}
	if err := uc.repo.ResetLoginFailures(ctx, user.ID); err != nil {
		return nil, fmt.Errorf("reset login failures: %w", err)
	}
	return uc.issueTokens(ctx, user)
}

func (uc *UseCase) RefreshToken(ctx context.Context, refreshToken string) (*domain.AuthToken, error) {
	h := sha256.Sum256([]byte(refreshToken))
	hash := fmt.Sprintf("%x", h)

	userID, err := uc.repo.GetRefreshToken(ctx, hash)
	if err != nil {
		return nil, fmt.Errorf("invalid refresh token")
	}
	if err := uc.repo.RevokeRefreshToken(ctx, hash); err != nil {
		return nil, fmt.Errorf("refresh failed")
	}
	user, err := uc.repo.GetUserByID(ctx, userID)
	if err != nil || user == nil || !user.IsActive {
		return nil, fmt.Errorf("refresh failed")
	}
	return uc.issueTokens(ctx, user)
}

func (uc *UseCase) Logout(ctx context.Context, refreshToken string) error {
	h := sha256.Sum256([]byte(refreshToken))
	hash := fmt.Sprintf("%x", h)
	if _, err := uc.repo.GetRefreshToken(ctx, hash); err != nil {
		return fmt.Errorf("invalid refresh token")
	}
	return uc.repo.RevokeRefreshToken(ctx, hash)
}

func (uc *UseCase) GetMe(ctx context.Context, userID string) (*domain.User, error) {
	user, err := uc.repo.GetUserByID(ctx, userID)
	if err != nil {
		return nil, err
	}
	if user == nil {
		return nil, ErrUserNotFound
	}
	return user, nil
}

// Setup creates the first system admin — only allowed when no admins exist yet.
func (uc *UseCase) Setup(ctx context.Context, employeeID, name, password string) (*domain.User, error) {
	n, err := uc.repo.CountAdmins(ctx)
	if err != nil {
		return nil, err
	}
	if n > 0 {
		return nil, ErrSetupDone
	}
	return uc.createUser(ctx, employeeID, name, password, true)
}

func (uc *UseCase) ListUsers(ctx context.Context, limit, offset int) ([]domain.User, int, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	return uc.repo.ListUsers(ctx, limit, offset)
}

func (uc *UseCase) CreateUser(ctx context.Context, employeeID, name, password string, isAdmin bool) (*domain.User, error) {
	return uc.createUser(ctx, employeeID, name, password, isAdmin)
}

func (uc *UseCase) UpdateUser(ctx context.Context, id, name string, isAdmin bool) (*domain.User, error) {
	user, err := uc.repo.GetUserByID(ctx, id)
	if err != nil || user == nil {
		return nil, ErrUserNotFound
	}
	if name != "" {
		user.Name = name
	}
	user.IsAdmin = isAdmin
	if err := uc.repo.UpdateUser(ctx, user); err != nil {
		return nil, err
	}
	return uc.repo.GetUserByID(ctx, id)
}

func (uc *UseCase) ResetPassword(ctx context.Context, id, newPassword string) error {
	if err := validatePassword(newPassword); err != nil {
		return err
	}
	user, err := uc.repo.GetUserByID(ctx, id)
	if err != nil || user == nil {
		return ErrUserNotFound
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	user.PasswordHash = string(hash)
	return uc.repo.UpdateUser(ctx, user)
}

func (uc *UseCase) DeactivateUser(ctx context.Context, id string) error {
	return uc.repo.DeactivateUser(ctx, id)
}

func (uc *UseCase) issueTokens(ctx context.Context, user *domain.User) (*domain.AuthToken, error) {
	accessToken, err := uc.jwt.GenerateAccessToken(domain.TokenClaims{
		UserID:     user.ID,
		EmployeeID: user.EmployeeID,
		Name:       user.Name,
		IsAdmin:    user.IsAdmin,
	})
	if err != nil {
		return nil, err
	}
	raw, hash, err := uc.jwt.GenerateRefreshToken()
	if err != nil {
		return nil, err
	}
	if err := uc.repo.SaveRefreshToken(ctx, user.ID, hash, uc.jwt.RefreshTokenTTLSeconds()); err != nil {
		return nil, err
	}
	return &domain.AuthToken{
		AccessToken:  accessToken,
		RefreshToken: raw,
		ExpiresIn:    uc.jwt.AccessTokenTTLSeconds(),
	}, nil
}

func (uc *UseCase) createUser(ctx context.Context, employeeID, name, password string, isAdmin bool) (*domain.User, error) {
	if err := validatePassword(password); err != nil {
		return nil, err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return nil, err
	}
	u := &domain.User{
		EmployeeID:   employeeID,
		Name:         name,
		PasswordHash: string(hash),
		IsAdmin:      isAdmin,
	}
	if err := uc.repo.CreateUser(ctx, u); err != nil {
		if isUniqueViolation(err) {
			return nil, ErrEmployeeIDTaken
		}
		return nil, err
	}
	return u, nil
}

// isUniqueViolation matches the driver's message for a unique constraint
// (users.employee_id), the same check dashboards use for names.
func isUniqueViolation(err error) bool {
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "unique") || strings.Contains(msg, "duplicate key")
}

func validatePassword(password string) error {
	if len([]rune(strings.TrimSpace(password))) < 12 {
		return ErrPasswordTooShort
	}
	return nil
}
