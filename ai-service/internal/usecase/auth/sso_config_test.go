package auth

import (
	"fmt"
	"strings"
	"testing"
)

func validSSO() SSOConfig {
	return SSOConfig{
		Enabled:         true,
		IssuerURL:       "https://sso.digitalx.srt/auth/realms/srt",
		ClientID:        "ai-platform",
		ClientSecret:    "test-only-secret-value",
		RedirectURL:     "https://tianyan.ai/api/ai/v1/auth/sso/callback",
		UserClaims:      DefaultSSOUserClaims,
		RequiredRole:    DefaultSSORole,
		FrontendOrigins: []string{"https://tianyan.ai"},
	}
}

func TestSSOConfigValidate(t *testing.T) {
	if err := validSSO().Validate(); err != nil {
		t.Fatalf("valid config rejected: %v", err)
	}
	if err := (SSOConfig{}).Validate(); err != nil {
		t.Fatalf("disabled config must not be validated: %v", err)
	}
	cases := map[string]struct {
		mutate func(*SSOConfig)
		key    string
	}{
		"issuer http":          {func(c *SSOConfig) { c.IssuerURL = "http://sso.digitalx.srt/auth/realms/srt" }, "OIDC_ISSUER_URL"},
		"issuer relative":      {func(c *SSOConfig) { c.IssuerURL = "/realms/srt" }, "OIDC_ISSUER_URL"},
		"issuer with query":    {func(c *SSOConfig) { c.IssuerURL += "?x=1" }, "OIDC_ISSUER_URL"},
		"issuer credentials":   {func(c *SSOConfig) { c.IssuerURL = "https://u:p@sso.digitalx.srt/a" }, "OIDC_ISSUER_URL"},
		"no client id":         {func(c *SSOConfig) { c.ClientID = " " }, "OIDC_CLIENT_ID"},
		"no secret":            {func(c *SSOConfig) { c.ClientSecret = "" }, "OIDC_CLIENT_SECRET"},
		"placeholder secret":   {func(c *SSOConfig) { c.ClientSecret = "change-me-please" }, "OIDC_CLIENT_SECRET"},
		"redirect http":        {func(c *SSOConfig) { c.RedirectURL = "http://tianyan.ai/cb" }, "OIDC_REDIRECT_URL"},
		"redirect fragment":    {func(c *SSOConfig) { c.RedirectURL += "#x" }, "OIDC_REDIRECT_URL"},
		"no claims":            {func(c *SSOConfig) { c.UserClaims = nil }, "OIDC_USER_CLAIMS"},
		"blank claim":          {func(c *SSOConfig) { c.UserClaims = []string{"employee_id", " "} }, "OIDC_USER_CLAIMS"},
		"no role (gate off)":   {func(c *SSOConfig) { c.RequiredRole = "  " }, "OIDC_REQUIRED_ROLE"},
		"no origins":           {func(c *SSOConfig) { c.FrontendOrigins = nil }, "OIDC_FRONTEND_ORIGINS"},
		"origin with path":     {func(c *SSOConfig) { c.FrontendOrigins = []string{"https://tianyan.ai/login"} }, "OIDC_FRONTEND_ORIGINS"},
		"origin http non-lan":  {func(c *SSOConfig) { c.FrontendOrigins = []string{"http://tianyan.ai"} }, "OIDC_FRONTEND_ORIGINS"},
		"origin second is bad": {func(c *SSOConfig) { c.FrontendOrigins = []string{"https://tianyan.ai", "tianyan.ai"} }, "OIDC_FRONTEND_ORIGINS"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			c := validSSO()
			tc.mutate(&c)
			err := c.Validate()
			if err == nil || !strings.Contains(err.Error(), tc.key) {
				t.Fatalf("want an error naming %s, got %v", tc.key, err)
			}
			if strings.Contains(err.Error(), "test-only-secret-value") {
				t.Fatal("error leaked the client secret")
			}
		})
	}
	// Plain http is allowed only for loopback development.
	c := validSSO()
	c.RedirectURL = "http://localhost:3000/cb"
	c.FrontendOrigins = []string{"http://localhost:3000"}
	if err := c.Validate(); err != nil {
		t.Fatalf("loopback http rejected: %v", err)
	}
}

func TestSSOConfigNeverPrintsSecret(t *testing.T) {
	c := validSSO()
	for _, out := range []string{fmt.Sprintf("%v", c), fmt.Sprintf("%+v", c), fmt.Sprintf("%#v", c), fmt.Sprint(c)} {
		if strings.Contains(out, c.ClientSecret) {
			t.Fatalf("secret leaked: %s", out)
		}
	}
}
