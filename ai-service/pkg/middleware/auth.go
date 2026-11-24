package middleware

import (
	"ai-service/internal/domain"
	"ai-service/pkg/jwt"
	"context"
	"net/http"
	"strings"
)

type contextKey string

const ClaimsKey contextKey = "claims"

// workerPaths authenticate via SERVICE_TOKEN (not JWT) — skip JWT check.
var workerPaths = []string{
	"/v1/workers/",
	"/internal/",
	"/v1/edge/",
	// /v1/pip/simple/ (the internal PEP 503 package index for Edges with no
	// public internet) is genuinely unauthenticated, not SERVICE_TOKEN-gated
	// like the rest of this list — pip itself makes the request, and
	// `pip install --index-url` has no mechanism to attach a bearer token.
	// See workflow_handler.go's pipSimpleIndex/pipSimplePackage doc comments
	// for the full reasoning (packages are non-secret and admin-curated).
	"/v1/pip/simple/",
	"/docs",
	"/openapi",
	"/v1/auth/login",
	"/v1/auth/refresh",
	"/v1/auth/logout",
	"/v1/auth/setup",
	// SSO login (ADR 011): the browser is not authenticated yet; state, cookie and one-time
	// ticket are checked inside the handlers.
	"/v1/auth/sso/",
	"/v1/auth/config", // which sign-in methods exist; no secrets
	"/health",
}

// Auth validates the Bearer token and stores claims in context.
func Auth(jwtManager *jwt.Manager, streamTickets *StreamTicketManager) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			// Skip JWT for explicitly excluded path prefixes.
			for _, p := range workerPaths {
				if strings.HasPrefix(r.URL.Path, p) {
					next.ServeHTTP(w, r)
					return
				}
			}

			// These exact POST callbacks authenticate via SERVICE_TOKEN in the handler.
			if isWorkerJobCallback(r) {
				next.ServeHTTP(w, r)
				return
			}

			if streamTickets != nil && isBrowserStreamPath(r.URL.Path) {
				claims, ok := streamTickets.Consume(r.URL.Query().Get("ticket"), r.URL.Path)
				if ok {
					ctx := context.WithValue(r.Context(), ClaimsKey, claims)
					next.ServeHTTP(w, r.WithContext(ctx))
					return
				}
			}

			var tokenStr string
			authHeader := r.Header.Get("Authorization")
			if authHeader != "" && strings.HasPrefix(authHeader, "Bearer ") {
				tokenStr = strings.TrimPrefix(authHeader, "Bearer ")
			}

			if tokenStr == "" {
				http.Error(w, `{"error":"missing authorization"}`, http.StatusUnauthorized)
				return
			}
			claims, err := jwtManager.ValidateAccessToken(tokenStr)
			if err != nil {
				http.Error(w, `{"error":"invalid token"}`, http.StatusUnauthorized)
				return
			}
			ctx := context.WithValue(r.Context(), ClaimsKey, claims)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func isWorkerJobCallback(r *http.Request) bool {
	if r.Method != http.MethodPost {
		return false
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 4 || parts[0] != "v1" || parts[1] != "jobs" || parts[2] == "" {
		return false
	}
	switch parts[3] {
	case "progress", "artifacts", "complete":
		return true
	default:
		return false
	}
}

// RequireAdmin returns 403 if the caller is not a system admin.
func RequireAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		claims, ok := r.Context().Value(ClaimsKey).(*domain.TokenClaims)
		if !ok || !claims.IsAdmin {
			http.Error(w, `{"error":"admin only"}`, http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// ClaimsFrom extracts TokenClaims from context (use inside handlers).
func ClaimsFrom(ctx context.Context) *domain.TokenClaims {
	c, _ := ctx.Value(ClaimsKey).(*domain.TokenClaims)
	return c
}
