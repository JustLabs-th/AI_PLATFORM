package middleware

import (
	"net/http"
	"net/url"
	"strings"
)

// sensitiveQueryKeys are query parameters that carry one-time or bearer credentials: the OAuth
// authorization code and its companions on the SSO callback (ADR 011), and the single-use tickets and
// tokens browsers put in URLs where headers are unavailable (WebSocket streams). They must never reach
// the access log.
var sensitiveQueryKeys = map[string]bool{
	"code": true, "state": true, "session_state": true, "ticket": true,
	"access_token": true, "refresh_token": true, "id_token": true, "token": true,
}

// RedactSensitiveQuery hides the values of sensitiveQueryKeys from chi's request logger, which prints
// r.RequestURI. Handlers read r.URL, which is left untouched, so behavior does not change: only a shallow copy
// of the request carries the redacted RequestURI. Register it before middleware.Logger.
func RedactSensitiveQuery(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if redacted, changed := redactRequestURI(r.RequestURI); changed {
			clone := *r
			clone.RequestURI = redacted
			r = &clone
		}
		next.ServeHTTP(w, r)
	})
}

// redactRequestURI keeps the path and every non-sensitive parameter exactly as received and replaces the
// value of each sensitive one with REDACTED. Keys are compared after percent-decoding and case-folding, so
// "%63ode" and "CODE" do not slip through.
func redactRequestURI(uri string) (string, bool) {
	base, query, found := strings.Cut(uri, "?")
	if !found || query == "" {
		return uri, false
	}
	parts := strings.Split(query, "&")
	changed := false
	for i, part := range parts {
		rawKey, _, hasValue := strings.Cut(part, "=")
		key, err := url.QueryUnescape(rawKey)
		if err != nil {
			key = rawKey
		}
		if sensitiveQueryKeys[strings.ToLower(key)] && (hasValue || key != "") {
			parts[i] = rawKey + "=REDACTED"
			changed = true
		}
	}
	if !changed {
		return uri, false
	}
	return base + "?" + strings.Join(parts, "&"), true
}
