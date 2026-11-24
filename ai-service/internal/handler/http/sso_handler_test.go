package http

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"ai-service/internal/domain"
	authuc "ai-service/internal/usecase/auth"

	"github.com/go-chi/chi/v5"
)

type fakeSSO struct {
	startErr, callbackErr, exchangeErr error
	gotReturnTo                        string
	gotState, gotBrowser, gotCode      string
	gotIdPError                        string
	gotTicket                          string
}

func (f *fakeSSO) Start(_ context.Context, returnTo string) (string, string, error) {
	f.gotReturnTo = returnTo
	return "https://idp.example/auth?x=1", "state-1", f.startErr
}

func (f *fakeSSO) Callback(_ context.Context, state, browser, code, idpErr string) (string, string, error) {
	f.gotState, f.gotBrowser, f.gotCode, f.gotIdPError = state, browser, code, idpErr
	return "https://tianyan.ai/login#sso_ticket=t1", authuc.SSOOutcomeOK, f.callbackErr
}

func (f *fakeSSO) Exchange(ticket string) (*domain.AuthToken, error) {
	f.gotTicket = ticket
	if f.exchangeErr != nil {
		return nil, f.exchangeErr
	}
	return &domain.AuthToken{AccessToken: "a", RefreshToken: "r", ExpiresIn: 900}, nil
}

func ssoRouter(f *fakeSSO) http.Handler {
	r := chi.NewMux()
	RegisterSSORoutes(r, f)
	return r
}

func do(h http.Handler, method, target, body string, mod func(*http.Request)) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	if mod != nil {
		mod(req)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func cookieNamed(rec *httptest.ResponseRecorder, name string) *http.Cookie {
	for _, c := range rec.Result().Cookies() {
		if c.Name == name {
			return c
		}
	}
	return nil
}

func TestSSOStartRedirectsAndBindsTheBrowser(t *testing.T) {
	f := &fakeSSO{}
	rec := do(ssoRouter(f), http.MethodGet, "/v1/auth/sso/start?return_to=https%3A%2F%2Ftianyan.ai%2Flogin", "", func(r *http.Request) {
		r.Header.Set("X-Forwarded-Proto", "https")
	})
	if rec.Code != http.StatusFound || rec.Header().Get("Location") != "https://idp.example/auth?x=1" {
		t.Fatalf("status %d location %q", rec.Code, rec.Header().Get("Location"))
	}
	if f.gotReturnTo != "https://tianyan.ai/login" {
		t.Fatalf("return_to = %q", f.gotReturnTo)
	}
	c := cookieNamed(rec, ssoCookie)
	if c == nil || c.Value != "state-1" || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.MaxAge != ssoCookieMaxAge {
		t.Fatalf("cookie = %+v", c)
	}
	if rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("redirect must not be cacheable")
	}
	// Plain http (local development) must still work, just without the Secure flag.
	rec = do(ssoRouter(f), http.MethodGet, "/v1/auth/sso/start?return_to=x", "", nil)
	if c := cookieNamed(rec, ssoCookie); c == nil || c.Secure {
		t.Fatalf("http cookie = %+v", c)
	}
}

func TestSSOStartErrors(t *testing.T) {
	for name, tc := range map[string]struct {
		err  error
		want int
	}{
		"bad return_to":          {authuc.ErrSSOBadReturn, http.StatusBadRequest},
		"too many pending":       {authuc.ErrSSOBusy, http.StatusServiceUnavailable},
		"identity provider down": {errors.New("oidc discovery failed: dial tcp"), http.StatusBadGateway},
	} {
		rec := do(ssoRouter(&fakeSSO{startErr: tc.err}), http.MethodGet, "/v1/auth/sso/start?return_to=x", "", nil)
		if rec.Code != tc.want || rec.Header().Get("Location") != "" || cookieNamed(rec, ssoCookie) != nil {
			t.Errorf("%s: status %d location %q cookie %v", name, rec.Code, rec.Header().Get("Location"), cookieNamed(rec, ssoCookie))
		}
		if strings.Contains(rec.Body.String(), "dial tcp") {
			t.Errorf("%s: internal error text leaked to the browser", name)
		}
	}
}

func TestSSOCallbackPassesTheCookieAndClearsIt(t *testing.T) {
	f := &fakeSSO{}
	rec := do(ssoRouter(f), http.MethodGet, "/v1/auth/sso/callback?state=s1&code=c1&error=", "", func(r *http.Request) {
		r.AddCookie(&http.Cookie{Name: ssoCookie, Value: "cookie-value"})
	})
	if rec.Code != http.StatusFound || rec.Header().Get("Location") != "https://tianyan.ai/login#sso_ticket=t1" {
		t.Fatalf("status %d location %q", rec.Code, rec.Header().Get("Location"))
	}
	if f.gotState != "s1" || f.gotBrowser != "cookie-value" || f.gotCode != "c1" {
		t.Fatalf("service saw %+v", f)
	}
	if c := cookieNamed(rec, ssoCookie); c == nil || c.MaxAge >= 0 {
		t.Fatalf("cookie not cleared: %+v", c)
	}
	// No cookie at all reaches the service as an empty browser binding.
	f = &fakeSSO{}
	do(ssoRouter(f), http.MethodGet, "/v1/auth/sso/callback?state=s1&code=c1", "", nil)
	if f.gotBrowser != "" {
		t.Fatalf("browser binding = %q", f.gotBrowser)
	}
	// error=access_denied from the IdP is forwarded.
	f = &fakeSSO{}
	do(ssoRouter(f), http.MethodGet, "/v1/auth/sso/callback?state=s1&error=access_denied", "", nil)
	if f.gotIdPError != "access_denied" {
		t.Fatalf("idp error = %q", f.gotIdPError)
	}
}

func TestSSOCallbackNeverRedirectsOnABadState(t *testing.T) {
	rec := do(ssoRouter(&fakeSSO{callbackErr: authuc.ErrSSOBadState}), http.MethodGet, "/v1/auth/sso/callback?state=s1&code=c1", "", nil)
	if rec.Code != http.StatusBadRequest || rec.Header().Get("Location") != "" {
		t.Fatalf("status %d location %q", rec.Code, rec.Header().Get("Location"))
	}
	rec = do(ssoRouter(&fakeSSO{callbackErr: errors.New("db down")}), http.MethodGet, "/v1/auth/sso/callback?state=s1", "", nil)
	if rec.Code != http.StatusInternalServerError || strings.Contains(rec.Body.String(), "db down") {
		t.Fatalf("status %d body %q", rec.Code, rec.Body.String())
	}
}

func TestSSOExchange(t *testing.T) {
	f := &fakeSSO{}
	rec := do(ssoRouter(f), http.MethodPost, "/v1/auth/sso/exchange", `{"ticket":"t1"}`, nil)
	if rec.Code != http.StatusOK || f.gotTicket != "t1" || !strings.Contains(rec.Body.String(), `"access_token":"a"`) ||
		!strings.Contains(rec.Body.String(), `"refresh_token":"r"`) || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("status %d body %q", rec.Code, rec.Body.String())
	}
	for name, body := range map[string]string{"empty body": "", "no ticket": `{}`, "not json": `x`, "oversized": `{"ticket":"` + strings.Repeat("a", maxExchangeBody) + `"}`} {
		if rec := do(ssoRouter(&fakeSSO{}), http.MethodPost, "/v1/auth/sso/exchange", body, nil); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d", name, rec.Code)
		}
	}
	rec = do(ssoRouter(&fakeSSO{exchangeErr: authuc.ErrSSOBadTicket}), http.MethodPost, "/v1/auth/sso/exchange", `{"ticket":"old"}`, nil)
	if rec.Code != http.StatusUnauthorized || strings.Contains(rec.Body.String(), "access_token") {
		t.Fatalf("status %d body %q", rec.Code, rec.Body.String())
	}
	// The ticket must travel in a POST body, never a URL that gets logged.
	if rec := do(ssoRouter(&fakeSSO{}), http.MethodGet, "/v1/auth/sso/exchange?ticket=t1", "", nil); rec.Code == http.StatusOK {
		t.Fatal("exchange answered a GET")
	}
}

type fakeConfigSource struct{ mode authuc.PasswordLoginMode }

func (f fakeConfigSource) PasswordLoginMode() authuc.PasswordLoginMode { return f.mode }

func TestAuthConfigEndpoint(t *testing.T) {
	for _, tc := range []struct {
		sso  bool
		mode authuc.PasswordLoginMode
		want string
	}{
		{true, authuc.PasswordLoginAdmins, `{"password_login":"admins","sso_enabled":true}`},
		{false, authuc.PasswordLoginAll, `{"password_login":"all","sso_enabled":false}`},
	} {
		r := chi.NewMux()
		RegisterAuthConfigRoute(r, fakeConfigSource{tc.mode}, tc.sso)
		rec := do(r, http.MethodGet, "/v1/auth/config", "", nil)
		if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != tc.want {
			t.Errorf("status %d body %q, want %s", rec.Code, rec.Body.String(), tc.want)
		}
		if strings.Contains(strings.ToLower(rec.Body.String()), "issuer") || strings.Contains(rec.Body.String(), "secret") {
			t.Error("auth config leaks identity-provider details")
		}
	}
}
