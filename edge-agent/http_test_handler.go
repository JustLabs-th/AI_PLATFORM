package main

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strings"
	"syscall"
	"time"
)

// POST /api/http-test lets an operator who is logged in to :9090 check that this Edge can reach an HTTP
// endpoint (an API a Workflow will call) before any camera or Workflow exists. It sits behind the local
// Basic Auth boundary like every device control; it is not a public monitor path.
//
// It is a reachability probe, not a proxy: the response body and headers are read and discarded, never
// returned. Anything the operator types (URL, header value, body) is used for the one request and is never
// stored or logged, and error text is built from fixed phrases so a URL with a secret in its query cannot
// leak back through a Go error string.
var httpTestTimeout = 10 * time.Second

const (
	httpTestMaxRequest = 64 << 10
	httpTestMaxBody    = 32 << 10
	httpTestMaxURL     = 2048
	httpTestMaxHeader  = 4096
	insecureTLSEnvName = "AI_HTTP_TOOL_ALLOW_INSECURE_TLS"
)

var (
	httpTestHeaderName = regexp.MustCompile(`^[A-Za-z0-9-]{1,64}$`)
	// Headers the transport owns or that would let a request pretend to be something else on the wire.
	httpTestForbiddenHeaders = map[string]bool{
		"host": true, "content-length": true, "transfer-encoding": true, "connection": true,
		"upgrade": true, "te": true, "trailer": true, "expect": true, "proxy-authorization": true,
	}
)

type httpTestRequest struct {
	URL         string `json:"url"`
	Method      string `json:"method"`
	Body        string `json:"body"`
	HeaderName  string `json:"header_name"`
	HeaderValue string `json:"header_value"`
}

type httpTestResult struct {
	// Reachable is true when the server answered at all, whatever the status.
	Reachable bool `json:"reachable"`
	// OK is true for a 2xx answer.
	OK         bool   `json:"ok"`
	Status     int    `json:"status,omitempty"`
	DurationMS int64  `json:"duration_ms"`
	ErrorKind  string `json:"error_kind,omitempty"`
	Message    string `json:"message"`
	// TLSVerified is false when the certificate check failed and was skipped because the operator enabled
	// AI_HTTP_TOOL_ALLOW_INSECURE_TLS for this Edge, exactly as the Workflow HTTP tool does.
	TLSVerified *bool `json:"tls_verified,omitempty"`
}

func handleHTTPTest(w http.ResponseWriter, r *http.Request) {
	// A form post from another site would carry the browser's cached Basic credentials; a JSON content type
	// cannot be sent cross-site without a preflight this server does not grant.
	if !strings.HasPrefix(strings.ToLower(r.Header.Get("Content-Type")), "application/json") {
		writeError(w, "Content-Type must be application/json", http.StatusUnsupportedMediaType)
		return
	}
	var req httpTestRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, httpTestMaxRequest)).Decode(&req); err != nil {
		writeError(w, "invalid request body", http.StatusBadRequest)
		return
	}
	target, method, header, msg := validateHTTPTest(req)
	if msg != "" {
		writeError(w, msg, http.StatusBadRequest)
		return
	}
	writeJSON(w, runHTTPTest(r.Context(), target, method, req.Body, header))
}

type testHeader struct{ name, value string }

// validateHTTPTest returns the parsed target, the method and the optional header, or a message for the operator.
func validateHTTPTest(req httpTestRequest) (*url.URL, string, *testHeader, string) {
	raw := strings.TrimSpace(req.URL)
	if raw == "" || len(raw) > httpTestMaxURL {
		return nil, "", nil, "enter a URL (up to 2048 characters)"
	}
	target, err := url.Parse(raw)
	if err != nil || (target.Scheme != "http" && target.Scheme != "https") || target.Hostname() == "" {
		return nil, "", nil, "the URL must start with http:// or https:// and include a host"
	}
	if target.User != nil {
		return nil, "", nil, "do not put a user name or password in the URL; use the header field instead"
	}
	method := strings.ToUpper(strings.TrimSpace(req.Method))
	if method == "" {
		method = http.MethodGet
	}
	if method != http.MethodGet && method != http.MethodHead && method != http.MethodPost {
		return nil, "", nil, "method must be GET, HEAD or POST"
	}
	if req.Body != "" && method != http.MethodPost {
		return nil, "", nil, "a body can only be sent with POST"
	}
	if len(req.Body) > httpTestMaxBody {
		return nil, "", nil, "the body is limited to 32 KB"
	}
	var header *testHeader
	name := strings.TrimSpace(req.HeaderName)
	if name != "" || req.HeaderValue != "" {
		if !httpTestHeaderName.MatchString(name) || httpTestForbiddenHeaders[strings.ToLower(name)] {
			return nil, "", nil, "header name is not allowed (letters, digits and - only)"
		}
		if len(req.HeaderValue) > httpTestMaxHeader || strings.ContainsAny(req.HeaderValue, "\r\n") {
			return nil, "", nil, "header value is too long or contains a line break"
		}
		header = &testHeader{name: name, value: req.HeaderValue}
	}
	return target, method, header, ""
}

func insecureTLSAllowed() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv(insecureTLSEnvName))) {
	case "1", "true", "yes":
		return true
	}
	return false
}

func runHTTPTest(ctx context.Context, target *url.URL, method, body string, header *testHeader) httpTestResult {
	started := time.Now()
	result, err := doHTTPTest(ctx, target, method, body, header, false)
	if err != nil && isCertError(err) && insecureTLSAllowed() {
		// Same behaviour as the Workflow HTTP tool: only a certificate failure, only when the operator opted in.
		result, err = doHTTPTest(ctx, target, method, body, header, true)
		verified := false
		result.TLSVerified = &verified
	}
	result.DurationMS = time.Since(started).Milliseconds()
	if err != nil {
		result.ErrorKind, result.Message = classifyHTTPTestError(err)
		return result
	}
	result.Reachable = true
	result.OK = result.Status >= 200 && result.Status < 300
	result.Message = describeHTTPStatus(result.Status)
	if result.TLSVerified != nil && !*result.TLSVerified {
		result.Message += " The certificate was not verified because " + insecureTLSEnvName + " is set on this Edge."
	}
	return result
}

func doHTTPTest(ctx context.Context, target *url.URL, method, body string, header *testHeader, skipVerify bool) (httpTestResult, error) {
	ctx, cancel := context.WithTimeout(ctx, httpTestTimeout)
	defer cancel()
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, target.String(), reader)
	if err != nil {
		return httpTestResult{}, err
	}
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if header != nil {
		req.Header.Set(header.name, header.value)
	}
	req.Header.Set("User-Agent", "edge-agent-http-test")
	transport := &http.Transport{
		Proxy:               nil, // the Workflow HTTP tool does not use a proxy, so neither does the test
		DialContext:         (&net.Dialer{Timeout: httpTestTimeout}).DialContext,
		TLSHandshakeTimeout: httpTestTimeout,
		DisableKeepAlives:   true,
	}
	if skipVerify {
		transport.TLSClientConfig = &tls.Config{InsecureSkipVerify: true} //nolint:gosec // operator opt-in, reported in the result
	}
	client := &http.Client{
		Transport: transport,
		// A redirect is an answer; following it could send the header to another host.
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := client.Do(req)
	if err != nil {
		return httpTestResult{}, err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
	return httpTestResult{Status: resp.StatusCode}, nil
}

func isCertError(err error) bool {
	var unknown x509.UnknownAuthorityError
	var invalid x509.CertificateInvalidError
	var host x509.HostnameError
	return errors.As(err, &unknown) || errors.As(err, &invalid) || errors.As(err, &host)
}

// classifyHTTPTestError maps a transport error to a stable kind and an operator-readable message. It never
// echoes err.Error(), which contains the full URL.
func classifyHTTPTestError(err error) (string, string) {
	var dnsErr *net.DNSError
	var recordErr tls.RecordHeaderError
	var netErr net.Error
	switch {
	case errors.As(err, &dnsErr):
		return "dns", "The host name could not be resolved. Check the spelling and the DNS server of this Edge."
	case isCertError(err):
		return "tls", "The server's certificate is not trusted by this Edge (unknown authority, expired or wrong host name). Install the CA on the Edge, or set " + insecureTLSEnvName + "=1 to skip the check."
	case errors.As(err, &recordErr):
		return "tls", "The port does not speak HTTPS. Try http:// instead of https://."
	case errors.Is(err, syscall.ECONNREFUSED) || strings.Contains(err.Error(), "refused"):
		return "refused", "The host answered but nothing listens on that port, or a firewall rejected the connection."
	case errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &netErr) && netErr.Timeout()):
		return "timeout", "No answer within 10 seconds. The host may be off, unreachable from this Edge, or filtered by a firewall."
	case errors.Is(err, syscall.ENETUNREACH) || errors.Is(err, syscall.EHOSTUNREACH):
		return "unreachable", "There is no route from this Edge to that network. Check the Edge's network and gateway."
	case errors.Is(err, context.Canceled):
		return "canceled", "The test was cancelled."
	}
	return "network", "The request failed before an answer was received. Check the address and the network."
}

func describeHTTPStatus(status int) string {
	switch {
	case status >= 200 && status < 300:
		return "Reached the server and it accepted the request."
	case status >= 300 && status < 400:
		return "Reached the server; it answered with a redirect (not followed)."
	case status == http.StatusUnauthorized || status == http.StatusForbidden:
		return "Reached the server, but it refused the credentials or the request (check the header and its value)."
	case status == http.StatusNotFound:
		return "Reached the server, but that path does not exist."
	case status >= 400 && status < 500:
		return "Reached the server, but it rejected the request."
	case status >= 500:
		return "Reached the server, but it reported an error of its own."
	}
	return "Reached the server."
}
