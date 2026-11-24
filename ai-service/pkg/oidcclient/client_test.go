package oidcclient

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"math/big"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

const (
	testClientID = "ai-platform"
	testSecret   = "test-only-client-secret"
	testNonce    = "nonce-123"
	testVerifier = "verifier-abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG"
)

// fakeIdP is a minimal TLS OpenID provider. Its knobs let a test corrupt one thing at a time.
type fakeIdP struct {
	srv           *httptest.Server
	key, otherKey *rsa.PrivateKey
	caFile        string

	signIDWithOther bool
	signATWithOther bool
	omitIDToken     bool
	mutateID        func(jwt.MapClaims)
	mutateAT        func(jwt.MapClaims)

	mu   sync.Mutex
	auth map[string]authReq // authorization requests seen at /auth, keyed by issued code
	seq  int
}

type authReq struct{ challenge, nonce string }

func newFakeIdP(t *testing.T) *fakeIdP {
	t.Helper()
	f := &fakeIdP{auth: map[string]authReq{}}
	var err error
	if f.key, err = rsa.GenerateKey(rand.Reader, 2048); err != nil {
		t.Fatal(err)
	}
	if f.otherKey, err = rsa.GenerateKey(rand.Reader, 2048); err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/.well-known/openid-configuration", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, map[string]any{
			"issuer": f.srv.URL, "authorization_endpoint": f.srv.URL + "/auth", "token_endpoint": f.srv.URL + "/token",
			"jwks_uri": f.srv.URL + "/jwks", "id_token_signing_alg_values_supported": []string{"RS256"},
		})
	})
	mux.HandleFunc("/jwks", func(w http.ResponseWriter, r *http.Request) {
		e := big.NewInt(int64(f.key.E)).Bytes()
		writeJSON(w, map[string]any{"keys": []map[string]string{{
			"kty": "RSA", "kid": "k1", "use": "sig", "alg": "RS256",
			"n": base64.RawURLEncoding.EncodeToString(f.key.N.Bytes()), "e": base64.RawURLEncoding.EncodeToString(e),
		}}})
	})
	mux.HandleFunc("/token", f.token)
	mux.HandleFunc("/auth", f.authorize)
	f.srv = httptest.NewTLSServer(mux)
	t.Cleanup(f.srv.Close)
	f.caFile = filepath.Join(t.TempDir(), "ca.pem")
	block := &pem.Block{Type: "CERTIFICATE", Bytes: f.srv.Certificate().Raw}
	if err := os.WriteFile(f.caFile, pem.EncodeToMemory(block), 0o600); err != nil {
		t.Fatal(err)
	}
	return f
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

func (f *fakeIdP) sign(claims jwt.MapClaims, other bool) string {
	key := f.key
	if other {
		key = f.otherKey
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	tok.Header["kid"] = "k1"
	s, err := tok.SignedString(key)
	if err != nil {
		panic(err)
	}
	return s
}

func (f *fakeIdP) token(w http.ResponseWriter, r *http.Request) {
	_ = r.ParseForm()
	user, pass, basic := r.BasicAuth()
	if !basic {
		user, pass = r.Form.Get("client_id"), r.Form.Get("client_secret")
	}
	// Codes issued by /auth carry that request's own PKCE challenge and nonce; "good-code" is the
	// fixed code used by the direct unit tests.
	f.mu.Lock()
	req, known := f.auth[r.Form.Get("code")]
	delete(f.auth, r.Form.Get("code")) // codes are single use
	f.mu.Unlock()
	if !known && r.Form.Get("code") == "good-code" {
		req, known = authReq{challenge: challengeOf(testVerifier), nonce: testNonce}, true
	}
	pkceOK := challengeOf(r.Form.Get("code_verifier")) == req.challenge
	if user != testClientID || pass != testSecret || !known || !pkceOK {
		w.WriteHeader(http.StatusBadRequest)
		writeJSON(w, map[string]string{"error": "invalid_grant"})
		return
	}
	now := time.Now()
	id := jwt.MapClaims{"iss": f.srv.URL, "sub": "kc-user-1", "aud": testClientID, "exp": now.Add(5 * time.Minute).Unix(),
		"iat": now.Unix(), "nonce": req.nonce, "employeeNumber": "015298", "preferred_username": "015298"}
	at := jwt.MapClaims{"iss": f.srv.URL, "sub": "kc-user-1", "aud": "account", "azp": testClientID,
		"exp": now.Add(5 * time.Minute).Unix(), "iat": now.Unix(),
		"realm_access": map[string]any{"roles": []string{"tianyan", "default-roles-srt"}}}
	if f.mutateID != nil {
		f.mutateID(id)
	}
	if f.mutateAT != nil {
		f.mutateAT(at)
	}
	out := map[string]any{"access_token": f.sign(at, f.signATWithOther), "token_type": "Bearer", "expires_in": 300}
	if !f.omitIDToken {
		out["id_token"] = f.sign(id, f.signIDWithOther)
	}
	writeJSON(w, out)
}

// authorize is the browser-facing endpoint: it records the PKCE challenge and nonce, then sends the
// browser back to redirect_uri with a code and the unchanged state, like Keycloak after a login.
func (f *fakeIdP) authorize(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if q.Get("client_id") != testClientID || q.Get("code_challenge_method") != "S256" || q.Get("code_challenge") == "" || q.Get("nonce") == "" {
		http.Error(w, "bad authorization request", http.StatusBadRequest)
		return
	}
	f.mu.Lock()
	f.seq++
	code := fmt.Sprintf("e2e-code-%d", f.seq)
	f.auth[code] = authReq{challenge: q.Get("code_challenge"), nonce: q.Get("nonce")}
	f.mu.Unlock()
	back, _ := url.Parse(q.Get("redirect_uri"))
	v := back.Query()
	v.Set("code", code)
	v.Set("state", q.Get("state"))
	back.RawQuery = v.Encode()
	http.Redirect(w, r, back.String(), http.StatusFound)
}

func challengeOf(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func (f *fakeIdP) client(t *testing.T, withCA bool) *Client {
	t.Helper()
	cfg := Config{IssuerURL: f.srv.URL, ClientID: testClientID, ClientSecret: testSecret, RedirectURL: "https://app.example/cb"}
	if withCA {
		cfg.CAFile = f.caFile
	}
	c, err := New(cfg)
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestAuthURLUsesPKCEStateAndNonce(t *testing.T) {
	c := newFakeIdP(t).client(t, true)
	raw, err := c.AuthURL(context.Background(), "state-1", testNonce, testVerifier)
	if err != nil {
		t.Fatal(err)
	}
	u, _ := url.Parse(raw)
	q := u.Query()
	want := map[string]string{"response_type": "code", "client_id": testClientID, "state": "state-1", "nonce": testNonce,
		"code_challenge_method": "S256", "code_challenge": challengeOf(testVerifier), "redirect_uri": "https://app.example/cb"}
	for k, v := range want {
		if q.Get(k) != v {
			t.Errorf("%s = %q, want %q", k, q.Get(k), v)
		}
	}
	if !strings.Contains(q.Get("scope"), "openid") {
		t.Errorf("scope %q lacks openid", q.Get("scope"))
	}
	if strings.Contains(raw, testSecret) || strings.Contains(raw, testVerifier) {
		t.Fatal("authorization URL leaks the client secret or the PKCE verifier")
	}
}

func TestCompleteVerifiesAndReadsRolesFromAccessToken(t *testing.T) {
	f := newFakeIdP(t)
	// A role placed in the ID token must never count; only the verified access token does.
	f.mutateID = func(c jwt.MapClaims) { c["realm_access"] = map[string]any{"roles": []string{"forged-in-id-token"}} }
	id, err := f.client(t, true).Complete(context.Background(), "good-code", testVerifier, testNonce)
	if err != nil {
		t.Fatal(err)
	}
	if id.Subject != "kc-user-1" || id.Claims["employeeNumber"] != "015298" {
		t.Fatalf("identity = %+v", id)
	}
	if strings.Join(id.Roles, ",") != "tianyan,default-roles-srt" {
		t.Fatalf("roles = %v", id.Roles)
	}
}

func TestCompleteRejects(t *testing.T) {
	past := time.Now().Add(-time.Hour).Unix()
	cases := map[string]struct {
		setup func(*fakeIdP)
		code  string
		nonce string
		ver   string
	}{
		"id token signed by another key":     {setup: func(f *fakeIdP) { f.signIDWithOther = true }},
		"access token signed by another key": {setup: func(f *fakeIdP) { f.signATWithOther = true }},
		"nonce mismatch":                     {nonce: "someone-elses-nonce"},
		"empty nonce":                        {nonce: "-"},
		"id token audience is another app":   {setup: func(f *fakeIdP) { f.mutateID = func(c jwt.MapClaims) { c["aud"] = "other-app" } }},
		"id token expired":                   {setup: func(f *fakeIdP) { f.mutateID = func(c jwt.MapClaims) { c["exp"] = past } }},
		"id token wrong issuer":              {setup: func(f *fakeIdP) { f.mutateID = func(c jwt.MapClaims) { c["iss"] = "https://evil.example" } }},
		"access token expired":               {setup: func(f *fakeIdP) { f.mutateAT = func(c jwt.MapClaims) { c["exp"] = past } }},
		"access token for another client": {setup: func(f *fakeIdP) {
			f.mutateAT = func(c jwt.MapClaims) { c["azp"] = "other-app"; c["aud"] = "account" }
		}},
		"tokens for different subjects": {setup: func(f *fakeIdP) { f.mutateAT = func(c jwt.MapClaims) { c["sub"] = "someone-else" } }},
		"no id token":                   {setup: func(f *fakeIdP) { f.omitIDToken = true }},
		"wrong authorization code":      {code: "stolen-code"},
		"wrong PKCE verifier":           {ver: "a-different-verifier-0123456789abcdefghijklmnopqrstuvwxyz"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			f := newFakeIdP(t)
			if tc.setup != nil {
				tc.setup(f)
			}
			code, nonce, ver := orDefault(tc.code, "good-code"), orDefault(tc.nonce, testNonce), orDefault(tc.ver, testVerifier)
			if nonce == "-" {
				nonce = ""
			}
			id, err := f.client(t, true).Complete(context.Background(), code, ver, nonce)
			if err == nil {
				t.Fatalf("accepted: %+v", id)
			}
			for _, secret := range []string{testSecret, ver} {
				if strings.Contains(err.Error(), secret) {
					t.Fatalf("error leaks a secret: %v", err)
				}
			}
		})
	}
}

func orDefault(v, d string) string {
	if v == "" {
		return d
	}
	return v
}

// TLS verification is never turned off: without the private CA the provider is unreachable.
func TestUntrustedCertificateIsRefused(t *testing.T) {
	f := newFakeIdP(t)
	if _, err := f.client(t, false).AuthURL(context.Background(), "s", testNonce, testVerifier); err == nil {
		t.Fatal("discovery succeeded without trusting the provider's CA")
	}
	if _, err := f.client(t, true).AuthURL(context.Background(), "s", testNonce, testVerifier); err != nil {
		t.Fatalf("with the CA configured: %v", err)
	}
}

func TestNewRejectsBadCAFile(t *testing.T) {
	bad := filepath.Join(t.TempDir(), "x.pem")
	_ = os.WriteFile(bad, []byte("nope"), 0o600)
	for _, p := range []string{bad, filepath.Join(t.TempDir(), "missing.pem")} {
		if _, err := New(Config{IssuerURL: "https://x", CAFile: p}); err == nil {
			t.Fatalf("accepted CA file %s", p)
		}
	}
}
