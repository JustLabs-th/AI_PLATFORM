package oidcclient

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/golang-jwt/jwt/v5"

	"ai-service/internal/domain"
	httphandler "ai-service/internal/handler/http"
	"ai-service/internal/repository"
	authuc "ai-service/internal/usecase/auth"
	jwtpkg "ai-service/pkg/jwt"
	"ai-service/pkg/middleware"
)

// e2eRepo implements only what SSO touches; anything else panics through the nil interface.
type e2eRepo struct {
	repository.AuthRepository
	user *domain.User
}

func (r *e2eRepo) GetUserBySSOSubject(_ context.Context, sub string) (*domain.User, error) {
	if r.user.SSOSubject != nil && *r.user.SSOSubject == sub {
		return r.user, nil
	}
	return nil, nil
}

func (r *e2eRepo) GetUserByEmployeeID(_ context.Context, id string) (*domain.User, error) {
	if r.user.EmployeeID == id {
		return r.user, nil
	}
	return nil, nil
}

func (r *e2eRepo) BindSSOSubject(_ context.Context, _, sub string) (bool, error) {
	if r.user.SSOSubject != nil {
		return false, nil
	}
	r.user.SSOSubject = &sub
	return true, nil
}

func (r *e2eRepo) SaveRefreshToken(context.Context, string, string, int) error { return nil }

type e2e struct {
	t    *testing.T
	idp  *fakeIdP
	app  *httptest.Server
	user *domain.User
}

func newE2E(t *testing.T) *e2e {
	t.Helper()
	idp := newFakeIdP(t)
	user := &domain.User{ID: "uuid-1", EmployeeID: "015298", Name: "Somchai", IsActive: true}
	manager := jwtpkg.NewManager(strings.Repeat("test-only-jwt-secret-", 3))
	app := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(app.Close)

	cfg := authuc.SSOConfig{
		Enabled: true, IssuerURL: idp.srv.URL, ClientID: testClientID, ClientSecret: testSecret,
		RedirectURL: app.URL + "/v1/auth/sso/callback", UserClaims: authuc.DefaultSSOUserClaims,
		RequiredRole: authuc.DefaultSSORole, FrontendOrigins: []string{app.URL},
	}
	client, err := New(Config{IssuerURL: cfg.IssuerURL, ClientID: cfg.ClientID, ClientSecret: cfg.ClientSecret, RedirectURL: cfg.RedirectURL, CAFile: idp.caFile})
	if err != nil {
		t.Fatal(err)
	}
	sso, err := authuc.NewSSO(authuc.New(&e2eRepo{user: user}, nil, manager), cfg, client)
	if err != nil {
		t.Fatal(err)
	}
	router := chi.NewMux()
	router.Use(middleware.Auth(manager, nil)) // the real JWT middleware sits in front of everything
	httphandler.RegisterSSORoutes(router, sso)
	router.Get("/v1/protected", func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, middleware.ClaimsFrom(r.Context()).EmployeeID)
	})
	app.Config.Handler = router
	return &e2e{t: t, idp: idp, app: app, user: user}
}

// browser follows redirects by hand, keeps cookies, and trusts the IdP private CA.
func (e *e2e) browser() *http.Client {
	jar, _ := cookiejar.New(nil)
	pool := x509.NewCertPool()
	pool.AddCert(e.idp.srv.Certificate())
	return &http.Client{
		Jar:           jar,
		Transport:     &http.Transport{TLSClientConfig: &tls.Config{RootCAs: pool}},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

func (e *e2e) get(c *http.Client, target string) *http.Response {
	e.t.Helper()
	resp, err := c.Get(target)
	if err != nil {
		e.t.Fatal(err)
	}
	_ = resp.Body.Close()
	return resp
}

func (e *e2e) startURL() string {
	return e.app.URL + "/v1/auth/sso/start?return_to=" + url.QueryEscape(e.app.URL+"/login")
}

// login performs start -> IdP -> callback and returns the callback URL and its response.
func (e *e2e) login(c *http.Client) (string, *http.Response) {
	e.t.Helper()
	start := e.get(c, e.startURL())
	if start.StatusCode != http.StatusFound {
		e.t.Fatalf("start: %d", start.StatusCode)
	}
	atIdP := e.get(c, start.Header.Get("Location"))
	if atIdP.StatusCode != http.StatusFound {
		e.t.Fatalf("idp authorize: %d", atIdP.StatusCode)
	}
	callback := atIdP.Header.Get("Location")
	return callback, e.get(c, callback)
}

func fragmentOf(t *testing.T, resp *http.Response) url.Values {
	t.Helper()
	u, err := url.Parse(resp.Header.Get("Location"))
	if err != nil {
		t.Fatal(err)
	}
	v, _ := url.ParseQuery(u.Fragment)
	return v
}

func TestSSOEndToEnd(t *testing.T) {
	e := newE2E(t)
	_, final := e.login(e.browser())
	if final.StatusCode != http.StatusFound {
		t.Fatalf("callback: %d", final.StatusCode)
	}
	ticket := fragmentOf(t, final).Get("sso_ticket")
	if ticket == "" || strings.Contains(final.Header.Get("Location"), "?") {
		t.Fatalf("callback redirect = %q", final.Header.Get("Location"))
	}

	exchange := func() (int, string) {
		resp, err := http.Post(e.app.URL+"/v1/auth/sso/exchange", "application/json", strings.NewReader(`{"ticket":"`+ticket+`"}`))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(body)
	}
	status, body := exchange()
	if status != http.StatusOK {
		t.Fatalf("exchange: %d %s", status, body)
	}
	var token domain.AuthToken
	if err := json.Unmarshal([]byte(body), &token); err != nil || token.AccessToken == "" || token.RefreshToken == "" {
		t.Fatalf("token body %q: %v", body, err)
	}
	if again, _ := exchange(); again != http.StatusUnauthorized {
		t.Fatalf("ticket reuse: %d", again)
	}

	// The platform token works against the real JWT middleware, and it is ours, not Keycloak's.
	req, _ := http.NewRequest(http.MethodGet, e.app.URL+"/v1/protected", nil)
	req.Header.Set("Authorization", "Bearer "+token.AccessToken)
	pr, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	got, _ := io.ReadAll(pr.Body)
	_ = pr.Body.Close()
	if pr.StatusCode != http.StatusOK || string(got) != "015298" {
		t.Fatalf("protected: %d %q", pr.StatusCode, got)
	}
	parsed, _, err := jwt.NewParser().ParseUnverified(token.AccessToken, jwt.MapClaims{})
	if err != nil {
		t.Fatal(err)
	}
	if iss, _ := parsed.Claims.(jwt.MapClaims)["iss"].(string); iss == e.idp.srv.URL {
		t.Fatal("the IdP token was handed to the browser instead of a platform token")
	}
	if e.user.SSOSubject == nil || *e.user.SSOSubject != "kc-user-1" {
		t.Fatalf("subject not bound: %v", e.user.SSOSubject)
	}
}

func TestSSOEndToEndRefusals(t *testing.T) {
	t.Run("callback replayed", func(t *testing.T) {
		e := newE2E(t)
		c := e.browser()
		callback, _ := e.login(c)
		if again := e.get(c, callback); again.StatusCode != http.StatusBadRequest {
			t.Fatalf("replay: %d", again.StatusCode)
		}
	})
	t.Run("callback delivered to a different browser", func(t *testing.T) {
		e := newE2E(t)
		attacker, victim := e.browser(), e.browser()
		// The attacker walks a login to the callback link, then gives that link to the victim.
		start := e.get(attacker, e.startURL())
		callback := e.get(attacker, start.Header.Get("Location")).Header.Get("Location")
		// The victim has a login of their own in progress, so their cookie holds a different state.
		e.get(victim, e.startURL())
		resp := e.get(victim, callback)
		if resp.StatusCode != http.StatusBadRequest || resp.Header.Get("Location") != "" {
			t.Fatalf("victim browser accepted a login it did not start: %d %q", resp.StatusCode, resp.Header.Get("Location"))
		}
	})
	t.Run("return_to on another site", func(t *testing.T) {
		e := newE2E(t)
		resp := e.get(e.browser(), e.app.URL+"/v1/auth/sso/start?return_to=https%3A%2F%2Fevil.example%2F")
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("start: %d", resp.StatusCode)
		}
	})
	cases := map[string]struct {
		setup func(*fakeIdP)
		want  string
	}{
		"no tianyan role": {func(f *fakeIdP) {
			f.mutateAT = func(c jwt.MapClaims) { c["realm_access"] = map[string]any{"roles": []string{"default-roles-srt"}} }
		}, "not_authorized"},
		"forged id token": {func(f *fakeIdP) { f.signIDWithOther = true }, "failed"},
		"unknown employee": {func(f *fakeIdP) {
			f.mutateID = func(c jwt.MapClaims) { c["employeeNumber"] = "999999"; c["preferred_username"] = "999999" }
		}, "not_registered"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			e := newE2E(t)
			tc.setup(e.idp)
			_, final := e.login(e.browser())
			f := fragmentOf(t, final)
			if f.Get("sso_error") != tc.want || f.Get("sso_ticket") != "" {
				t.Fatalf("redirect %q", final.Header.Get("Location"))
			}
			if e.user.SSOSubject != nil {
				t.Fatal("a refused login bound the account")
			}
		})
	}
}
