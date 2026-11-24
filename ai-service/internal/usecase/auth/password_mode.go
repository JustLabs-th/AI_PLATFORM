package auth

import (
	"errors"
	"fmt"
	"strings"
)

// PasswordLoginMode says who may still sign in with a platform password once SSO exists (ADR 011).
type PasswordLoginMode string

const (
	// PasswordLoginAll keeps password sign-in for every account (the behavior before SSO).
	PasswordLoginAll PasswordLoginMode = "all"
	// PasswordLoginAdmins limits password sign-in to system admins: the break-glass path when the
	// identity provider is down. Everyone else must use SSO.
	PasswordLoginAdmins PasswordLoginMode = "admins"
)

// ErrPasswordLoginRestricted is returned only after the password was verified, so it tells nothing
// to someone who does not already hold the account's password.
var ErrPasswordLoginRestricted = errors.New("password sign-in is limited to administrators; use SSO")

func ParsePasswordLoginMode(raw string, ssoEnabled bool) (PasswordLoginMode, error) {
	switch mode := PasswordLoginMode(strings.ToLower(strings.TrimSpace(raw))); mode {
	case "", PasswordLoginAll:
		return PasswordLoginAll, nil
	case PasswordLoginAdmins:
		if !ssoEnabled {
			return "", fmt.Errorf("AUTH_PASSWORD_LOGIN=admins requires OIDC_ENABLED=true, otherwise nobody else could sign in")
		}
		return mode, nil
	default:
		return "", fmt.Errorf("AUTH_PASSWORD_LOGIN must be all or admins")
	}
}

// SetPasswordLoginMode applies the mode at startup. The zero value behaves as PasswordLoginAll.
func (uc *UseCase) SetPasswordLoginMode(mode PasswordLoginMode) { uc.passwordMode = mode }

// PasswordLoginMode reports the active mode for the public auth-config endpoint.
func (uc *UseCase) PasswordLoginMode() PasswordLoginMode {
	if uc.passwordMode == "" {
		return PasswordLoginAll
	}
	return uc.passwordMode
}
