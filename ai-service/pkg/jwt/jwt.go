package jwt

import (
	"ai-service/internal/domain"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	AccessTokenTTL  = time.Hour
	RefreshTokenTTL = 7 * 24 * time.Hour
)

type Manager struct {
	secret []byte
}

func NewManager(secret string) *Manager {
	return &Manager{secret: []byte(secret)}
}

type claims struct {
	jwt.RegisteredClaims
	EmployeeID string `json:"employee_id"`
	Name       string `json:"name"`
	IsAdmin    bool   `json:"is_admin"`
}

func (m *Manager) GenerateAccessToken(tc domain.TokenClaims) (string, error) {
	c := &claims{
		RegisteredClaims: jwt.RegisteredClaims{
			Subject:   tc.UserID,
			IssuedAt:  jwt.NewNumericDate(time.Now()),
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(AccessTokenTTL)),
		},
		EmployeeID: tc.EmployeeID,
		Name:       tc.Name,
		IsAdmin:    tc.IsAdmin,
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, c).SignedString(m.secret)
}

// GenerateRefreshToken returns the raw token string and its SHA-256 hex hash.
func (m *Manager) GenerateRefreshToken() (raw, hash string, err error) {
	b := make([]byte, 32)
	if _, err = rand.Read(b); err != nil {
		return "", "", fmt.Errorf("generate refresh token: %w", err)
	}
	raw = base64.URLEncoding.EncodeToString(b)
	h := sha256.Sum256([]byte(raw))
	hash = fmt.Sprintf("%x", h)
	return raw, hash, nil
}

func (m *Manager) ValidateAccessToken(tokenStr string) (*domain.TokenClaims, error) {
	t, err := jwt.ParseWithClaims(tokenStr, &claims{}, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method")
		}
		return m.secret, nil
	})
	if err != nil || !t.Valid {
		return nil, fmt.Errorf("invalid token")
	}
	c, ok := t.Claims.(*claims)
	if !ok {
		return nil, fmt.Errorf("invalid claims")
	}
	return &domain.TokenClaims{
		UserID:     c.Subject,
		EmployeeID: c.EmployeeID,
		Name:       c.Name,
		IsAdmin:    c.IsAdmin,
	}, nil
}

func (m *Manager) AccessTokenTTLSeconds() int {
	return int(AccessTokenTTL.Seconds())
}

func (m *Manager) RefreshTokenTTLSeconds() int {
	return int(RefreshTokenTTL.Seconds())
}
