package middleware

import (
	"bytes"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	chimw "github.com/go-chi/chi/v5/middleware"
)

func TestRedactRequestURI(t *testing.T) {
	cases := []struct {
		in, want string
		changed  bool
	}{
		{"/v1/auth/sso/callback?state=S1&session_state=S2&iss=https%3A%2F%2Fsso&code=C1",
			"/v1/auth/sso/callback?state=REDACTED&session_state=REDACTED&iss=https%3A%2F%2Fsso&code=REDACTED", true},
		{"/v1/jobs/1/stream?ticket=T1&x=1", "/v1/jobs/1/stream?ticket=REDACTED&x=1", true},
		{"/x?CODE=C1", "/x?CODE=REDACTED", true},                     // case-insensitive
		{"/x?%63ode=C1", "/x?%63ode=REDACTED", true},                 // percent-encoded key
		{"/x?code=a&code=b", "/x?code=REDACTED&code=REDACTED", true}, // repeated key
		{"/x?code=", "/x?code=REDACTED", true},
		{"/v1/auth/sso/start?return_to=https%3A%2F%2Ftianyan.ai%2F", "/v1/auth/sso/start?return_to=https%3A%2F%2Ftianyan.ai%2F", false},
		{"/v1/projects?limit=20&offset=0", "/v1/projects?limit=20&offset=0", false},
		{"/health", "/health", false},
		{"/x?", "/x?", false},
		{"/x?codex=1&decode=2", "/x?codex=1&decode=2", false}, // look-alike keys stay readable
	}
	for _, tc := range cases {
		got, changed := redactRequestURI(tc.in)
		if got != tc.want || changed != tc.changed {
			t.Errorf("%q -> %q (changed=%v), want %q (changed=%v)", tc.in, got, changed, tc.want, tc.changed)
		}
	}
}

// End to end through chi's real request logger: the log must not contain the credentials, and the handler must
// still receive them (redaction is for the log only).
func TestAccessLogNeverContainsTheAuthorizationCode(t *testing.T) {
	var logged bytes.Buffer
	logger := chimw.RequestLogger(&chimw.DefaultLogFormatter{Logger: log.New(&logged, "", 0), NoColor: true})
	var seenCode, seenState string
	handler := RedactSensitiveQuery(logger(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenCode, seenState = r.URL.Query().Get("code"), r.URL.Query().Get("state")
		w.WriteHeader(http.StatusFound)
	})))

	req := httptest.NewRequest(http.MethodGet, "/v1/auth/sso/callback?state=SECRETSTATE&session_state=SECRETSESSION&code=SECRETCODE&iss=https%3A%2F%2Fsso.digitalx.srt", nil)
	handler.ServeHTTP(httptest.NewRecorder(), req)

	if seenCode != "SECRETCODE" || seenState != "SECRETSTATE" {
		t.Fatalf("the handler must still see the real parameters, got code=%q state=%q", seenCode, seenState)
	}
	out := logged.String()
	for _, secret := range []string{"SECRETCODE", "SECRETSTATE", "SECRETSESSION"} {
		if strings.Contains(out, secret) {
			t.Fatalf("access log leaks %s: %s", secret, out)
		}
	}
	if !strings.Contains(out, "/v1/auth/sso/callback?") || !strings.Contains(out, "code=REDACTED") || !strings.Contains(out, "iss=https%3A%2F%2Fsso.digitalx.srt") {
		t.Fatalf("the log line should keep the path and harmless parameters: %s", out)
	}
}

func TestRedactionLeavesTheOriginalRequestAlone(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/x?code=C1", nil)
	var inner *http.Request
	RedactSensitiveQuery(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { inner = r })).ServeHTTP(httptest.NewRecorder(), req)
	if req.RequestURI != "/x?code=C1" {
		t.Fatalf("caller's request was mutated: %q", req.RequestURI)
	}
	if inner.RequestURI != "/x?code=REDACTED" || inner.URL.RawQuery != "code=C1" {
		t.Fatalf("inner request: RequestURI=%q RawQuery=%q", inner.RequestURI, inner.URL.RawQuery)
	}
}
