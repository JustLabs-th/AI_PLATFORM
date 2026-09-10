package middleware

import (
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

type OriginPolicy struct {
	allowed map[string]struct{}
}

func NewOriginPolicy(raw string) (*OriginPolicy, error) {
	policy := &OriginPolicy{allowed: make(map[string]struct{})}
	for _, value := range strings.Split(raw, ",") {
		origin := strings.TrimSpace(value)
		if origin == "" {
			continue
		}
		parsed, err := url.Parse(origin)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" || parsed.User != nil || parsed.Path != "" || parsed.RawQuery != "" || parsed.Fragment != "" {
			return nil, fmt.Errorf("invalid browser origin %q", origin)
		}
		policy.allowed[parsed.Scheme+"://"+parsed.Host] = struct{}{}
	}
	if len(policy.allowed) == 0 {
		return nil, fmt.Errorf("at least one browser origin is required")
	}
	return policy, nil
}

func (p *OriginPolicy) Allows(origin string) bool {
	_, ok := p.allowed[origin]
	return ok
}

func (p *OriginPolicy) AllowsRequest(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	return origin == "" || p.Allows(origin)
}

func (p *OriginPolicy) Handler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin != "" {
			w.Header().Add("Vary", "Origin")
			if !p.Allows(origin) {
				http.Error(w, `{"error":"origin not allowed"}`, http.StatusForbidden)
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Credentials", "false")
			w.Header().Set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization,Content-Type")
			w.Header().Set("Access-Control-Expose-Headers", "X-Frame-Sequence,X-Session-Status")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
