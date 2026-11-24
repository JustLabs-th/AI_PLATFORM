package auth

import (
	"context"
	"errors"
	"strings"
	"testing"

	"ai-service/internal/domain"
	"ai-service/pkg/jwt"

	"golang.org/x/crypto/bcrypt"
)

const testPassword = "correct-horse-battery"

func passwordUser(id string, admin bool) *domain.User {
	hash, _ := bcrypt.GenerateFromPassword([]byte(testPassword), bcrypt.MinCost)
	u := person(id, admin)
	u.PasswordHash = string(hash)
	return u
}

func TestPasswordLoginModes(t *testing.T) {
	cases := []struct {
		name    string
		mode    PasswordLoginMode
		admin   bool
		pass    string
		wantErr error
	}{
		{"all: member signs in", PasswordLoginAll, false, testPassword, nil},
		{"unset mode behaves as all", "", false, testPassword, nil},
		{"admins: admin signs in", PasswordLoginAdmins, true, testPassword, nil},
		{"admins: member is sent to SSO", PasswordLoginAdmins, false, testPassword, ErrPasswordLoginRestricted},
		{"admins: wrong password stays an ordinary failure", PasswordLoginAdmins, false, "wrong-password-123", ErrInvalidCredentials},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := &fakeAuthRepo{users: []*domain.User{passwordUser("015298", tc.admin)}}
			uc := New(repo, nil, jwt.NewManager(strings.Repeat("test-only-jwt-secret-", 3)))
			uc.SetPasswordLoginMode(tc.mode)
			token, err := uc.Login(context.Background(), "015298", tc.pass)
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("err = %v, want %v", err, tc.wantErr)
			}
			if tc.wantErr != nil && (token != nil || repo.refreshSave != 0) {
				t.Fatal("a refused sign-in issued tokens")
			}
			if tc.wantErr == nil && (token == nil || token.AccessToken == "") {
				t.Fatal("no token issued")
			}
		})
	}
}

// SSO sessions are not password sessions: restricting passwords must not break refreshing them.
func TestAdminsModeStillRefreshesAnSSOSession(t *testing.T) {
	repo := &fakeAuthRepo{users: []*domain.User{person("015298", false)}}
	uc := New(repo, nil, jwt.NewManager(strings.Repeat("test-only-jwt-secret-", 3)))
	uc.SetPasswordLoginMode(PasswordLoginAdmins)
	if _, err := uc.issueTokens(context.Background(), repo.users[0]); err != nil {
		t.Fatal(err)
	}
}

func TestParsePasswordLoginMode(t *testing.T) {
	ok := map[string]PasswordLoginMode{"": PasswordLoginAll, " ALL ": PasswordLoginAll, "admins": PasswordLoginAdmins, "Admins": PasswordLoginAdmins}
	for raw, want := range ok {
		if got, err := ParsePasswordLoginMode(raw, true); err != nil || got != want {
			t.Errorf("%q: got %q, %v", raw, got, err)
		}
	}
	if _, err := ParsePasswordLoginMode("admins", false); err == nil || !strings.Contains(err.Error(), "OIDC_ENABLED") {
		t.Errorf("admins without SSO accepted: %v", err)
	}
	for _, bad := range []string{"off", "none", "true", "admin"} {
		if _, err := ParsePasswordLoginMode(bad, true); err == nil || !strings.Contains(err.Error(), "AUTH_PASSWORD_LOGIN") {
			t.Errorf("%q accepted: %v", bad, err)
		}
	}
}
