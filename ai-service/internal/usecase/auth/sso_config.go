package auth

import (
	"errors"
	"fmt"
	"net/url"
	"strings"
)

// DefaultSSORole is the Keycloak realm role a person must hold to sign in through SSO.
const DefaultSSORole = "tianyan"

// DefaultSSOUserClaims is the ordered list of token claims tried when matching an
// SSO identity to users.employee_id. Which one Keycloak really sends is confirmed
// against a real token (plan.md Phase 1.1, slice 4).
var DefaultSSOUserClaims = []string{"employee_id", "employeeNumber", "srt.adUsername", "preferred_username"}

// SSOConfig is the validated OIDC client configuration. It carries a client secret,
// so it must never be logged or serialized; String/GoString redact it.
type SSOConfig struct {
	Enabled         bool
	IssuerURL       string // compared to the token `iss` exactly; do not normalize
	ClientID        string
	ClientSecret    string
	RedirectURL     string
	UserClaims      []string
	RequiredRole    string
	CAFile          string   // optional PEM bundle for a private CA; TLS verification is never disabled
	FrontendOrigins []string // origins the browser may be sent back to after login
	// AutoProvision creates a non-admin platform user on the first SSO login of someone who passed
	// the role gate and carries a usable employee claim but has no platform user yet. Off by default
	// (ADR 011 originally refused this); it never grants admin or any project membership.
	AutoProvision bool
}

func (c SSOConfig) String() string   { return fmt.Sprintf("SSOConfig{enabled=%t}", c.Enabled) }
func (c SSOConfig) GoString() string { return c.String() }

// Validate checks a configuration that has Enabled set. Errors name settings, never values.
func (c SSOConfig) Validate() error {
	if !c.Enabled {
		return nil
	}
	if err := checkURL("OIDC_ISSUER_URL", c.IssuerURL, false); err != nil {
		return err
	}
	if strings.TrimSpace(c.ClientID) == "" {
		return errors.New("OIDC_CLIENT_ID is required")
	}
	secret := strings.ToLower(strings.TrimSpace(c.ClientSecret))
	if secret == "" {
		return errors.New("OIDC_CLIENT_SECRET is required")
	}
	if strings.HasPrefix(secret, "change-me") {
		return errors.New("OIDC_CLIENT_SECRET must not use a placeholder credential")
	}
	if err := checkURL("OIDC_REDIRECT_URL", c.RedirectURL, false); err != nil {
		return err
	}
	if len(c.UserClaims) == 0 {
		return errors.New("OIDC_USER_CLAIMS must list at least one claim")
	}
	for _, claim := range c.UserClaims {
		if strings.TrimSpace(claim) == "" || claim != strings.TrimSpace(claim) {
			return errors.New("OIDC_USER_CLAIMS contains an empty or padded claim name")
		}
	}
	if strings.TrimSpace(c.RequiredRole) == "" {
		return errors.New("OIDC_REQUIRED_ROLE is required: SSO has no access gate-off setting")
	}
	if len(c.FrontendOrigins) == 0 {
		return errors.New("OIDC_FRONTEND_ORIGINS must list at least one origin")
	}
	for _, origin := range c.FrontendOrigins {
		if err := checkURL("OIDC_FRONTEND_ORIGINS", origin, true); err != nil {
			return err
		}
	}
	return nil
}

// checkURL requires an absolute https URL (http only for loopback development),
// with no credentials or fragment; originOnly additionally forbids path and query.
func checkURL(key, raw string, originOnly bool) error {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.Hostname() == "" {
		return fmt.Errorf("%s must be an absolute URL", key)
	}
	loopback := u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"
	if u.Scheme != "https" && !(u.Scheme == "http" && loopback) {
		return fmt.Errorf("%s must use https", key)
	}
	if u.User != nil || u.Fragment != "" || u.RawFragment != "" {
		return fmt.Errorf("%s must not contain credentials or a fragment", key)
	}
	if u.RawQuery != "" || u.ForceQuery {
		return fmt.Errorf("%s must not contain a query", key)
	}
	if originOnly && (u.Path != "" || u.RawPath != "") {
		return fmt.Errorf("%s must be an origin without a path", key)
	}
	return nil
}
