package main

import (
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func postHTTPTest(t *testing.T, body string, contentType string) (int, httpTestResult, string) {
	t.Helper()
	req := httptest.NewRequest(http.MethodPost, "/api/http-test", strings.NewReader(body))
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	rec := httptest.NewRecorder()
	handleHTTPTest(rec, req)
	var result httpTestResult
	_ = json.Unmarshal(rec.Body.Bytes(), &result)
	return rec.Code, result, rec.Body.String()
}

func jsonBody(t *testing.T, v map[string]string) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func TestHTTPTestReachesAServerAndHidesTheReply(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("secret-reply-body"))
	}))
	defer srv.Close()
	code, res, raw := postHTTPTest(t, jsonBody(t, map[string]string{"url": srv.URL}), "application/json")
	if code != 200 || !res.Reachable || !res.OK || res.Status != 200 {
		t.Fatalf("expected a 200 answer, got code=%d %+v", code, res)
	}
	if strings.Contains(raw, "secret-reply-body") {
		t.Fatal("the response body must never be returned")
	}
}

func TestHTTPTestReportsAnErrorStatusAsReachable(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(401) }))
	defer srv.Close()
	_, res, _ := postHTTPTest(t, jsonBody(t, map[string]string{"url": srv.URL}), "application/json")
	if !res.Reachable || res.OK || res.Status != 401 || !strings.Contains(res.Message, "credentials") {
		t.Fatalf("a 401 is reachable but not ok: %+v", res)
	}
}

func TestHTTPTestSendsTheHeaderAndBodyAndDoesNotFollowRedirects(t *testing.T) {
	var gotHeader, gotBody, gotMethod string
	target := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("the redirect target must not be called")
	}))
	defer target.Close()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotHeader = r.Header.Get("X-Api-Key")
		gotMethod = r.Method
		buf := make([]byte, 64)
		n, _ := r.Body.Read(buf)
		gotBody = string(buf[:n])
		http.Redirect(w, r, target.URL, http.StatusFound)
	}))
	defer srv.Close()
	_, res, _ := postHTTPTest(t, jsonBody(t, map[string]string{
		"url": srv.URL, "method": "post", "body": `{"value":1}`, "header_name": "X-Api-Key", "header_value": "k-123",
	}), "application/json")
	if gotMethod != "POST" || gotHeader != "k-123" || gotBody != `{"value":1}` {
		t.Fatalf("request not sent as asked: %q %q %q", gotMethod, gotHeader, gotBody)
	}
	if res.Status != 302 || !res.Reachable || res.OK {
		t.Fatalf("a redirect is an answer, not followed: %+v", res)
	}
}

func TestHTTPTestClassifiesFailures(t *testing.T) {
	// A port that was open a moment ago and is now closed.
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	closed := l.Addr().String()
	l.Close()
	_, res, _ := postHTTPTest(t, jsonBody(t, map[string]string{"url": "http://" + closed + "/?token=top-secret"}), "application/json")
	if res.Reachable || res.ErrorKind != "refused" {
		t.Fatalf("closed port: %+v", res)
	}
	if strings.Contains(res.Message, "top-secret") || strings.Contains(res.Message, closed) {
		t.Fatalf("the message must not echo the URL: %q", res.Message)
	}
	_, res, _ = postHTTPTest(t, jsonBody(t, map[string]string{"url": "http://no-such-host.invalid/"}), "application/json")
	if res.ErrorKind != "dns" {
		t.Fatalf("unknown host: %+v", res)
	}
}

func TestHTTPTestTimesOut(t *testing.T) {
	old := httpTestTimeout
	httpTestTimeout = 150 * time.Millisecond
	defer func() { httpTestTimeout = old }()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { time.Sleep(time.Second) }))
	defer srv.Close()
	_, res, _ := postHTTPTest(t, jsonBody(t, map[string]string{"url": srv.URL}), "application/json")
	if res.Reachable || res.ErrorKind != "timeout" {
		t.Fatalf("slow server: %+v", res)
	}
}

func TestHTTPTestTLSNeedsTheOptIn(t *testing.T) {
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer srv.Close()
	t.Setenv(insecureTLSEnvName, "")
	_, res, _ := postHTTPTest(t, jsonBody(t, map[string]string{"url": srv.URL}), "application/json")
	if res.Reachable || res.ErrorKind != "tls" {
		t.Fatalf("an untrusted certificate must fail by default: %+v", res)
	}
	t.Setenv(insecureTLSEnvName, "1")
	_, res, _ = postHTTPTest(t, jsonBody(t, map[string]string{"url": srv.URL}), "application/json")
	if !res.OK || res.TLSVerified == nil || *res.TLSVerified || !strings.Contains(res.Message, "not verified") {
		t.Fatalf("with the opt-in the call goes through and says it was not verified: %+v", res)
	}
}

func TestHTTPTestRejectsBadInput(t *testing.T) {
	cases := map[string]map[string]string{
		"empty url":          {"url": ""},
		"ftp":                {"url": "ftp://x/"},
		"no host":            {"url": "http:///x"},
		"credentials in url": {"url": "http://u:p@example.com/"},
		"method":             {"url": "http://example.com/", "method": "DELETE"},
		"body with get":      {"url": "http://example.com/", "method": "GET", "body": "x"},
		"host header":        {"url": "http://example.com/", "header_name": "Host", "header_value": "x"},
		"header injection":   {"url": "http://example.com/", "header_name": "X-A", "header_value": "a\r\nX-B: c"},
		"bad header name":    {"url": "http://example.com/", "header_name": "X A", "header_value": "x"},
		"value without name": {"url": "http://example.com/", "header_value": "x"},
	}
	for name, req := range cases {
		code, _, raw := postHTTPTest(t, jsonBody(t, req), "application/json")
		if code != http.StatusBadRequest {
			t.Errorf("%s: want 400, got %d %s", name, code, raw)
		}
	}
	if code, _, _ := postHTTPTest(t, `{"url":"http://example.com/"}`, "text/plain"); code != http.StatusUnsupportedMediaType {
		t.Errorf("a non-JSON content type must be refused, got %d", code)
	}
	if code, _, _ := postHTTPTest(t, `{"url":`, "application/json"); code != http.StatusBadRequest {
		t.Errorf("malformed JSON must be 400, got %d", code)
	}
}

func TestHTTPTestRouteIsBehindLogin(t *testing.T) {
	u, err := url.Parse("/api/http-test")
	if err != nil {
		t.Fatal(err)
	}
	if isPublicMonitorPath(u) {
		t.Fatal("/api/http-test must require the local login")
	}
}
