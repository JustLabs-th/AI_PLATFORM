package http

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"

	"ai-service/internal/domain"
	authuc "ai-service/internal/usecase/auth"

	"github.com/go-chi/chi/v5"
)

// ssoCookie binds a login to the browser that started it (ADR 011). It carries only the random
// state value, never a token.
const (
	ssoCookie       = "tianyan_sso_state"
	ssoCookieMaxAge = 300
	maxExchangeBody = 4 << 10
)

type ssoService interface {
	Start(ctx context.Context, returnTo string) (authURL, state string, err error)
	Callback(ctx context.Context, state, browserState, code, idpError string) (redirect, outcome string, err error)
	Exchange(ticket string) (*domain.AuthToken, error)
}

// RegisterSSORoutes mounts the Keycloak login endpoints. They are public (no JWT) and live under
// /v1/auth/, so they share the authentication rate limiter.
func RegisterSSORoutes(router chi.Router, svc ssoService) {
	h := &ssoHandler{svc: svc}
	router.Get("/v1/auth/sso/start", h.start)
	router.Get("/v1/auth/sso/callback", h.callback)
	router.Post("/v1/auth/sso/exchange", h.exchange)
}

type ssoHandler struct{ svc ssoService }

func noStore(w http.ResponseWriter) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
}

func ssoError(w http.ResponseWriter, status int, msg string) {
	noStore(w)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

func secureRequest(r *http.Request) bool {
	return r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"
}

func (h *ssoHandler) start(w http.ResponseWriter, r *http.Request) {
	authURL, state, err := h.svc.Start(r.Context(), r.URL.Query().Get("return_to"))
	switch {
	case errors.Is(err, authuc.ErrSSOBadReturn):
		ssoError(w, http.StatusBadRequest, "invalid return_to")
		return
	case errors.Is(err, authuc.ErrSSOBusy):
		ssoError(w, http.StatusServiceUnavailable, "too many pending logins, retry shortly")
		return
	case err != nil:
		log.Printf("sso: start failed: %v", err)
		ssoError(w, http.StatusBadGateway, "identity provider unavailable")
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: ssoCookie, Value: state, Path: "/", MaxAge: ssoCookieMaxAge,
		HttpOnly: true, Secure: secureRequest(r), SameSite: http.SameSiteLaxMode,
	})
	noStore(w)
	http.Redirect(w, r, authURL, http.StatusFound)
}

func (h *ssoHandler) callback(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var browserState string
	if c, err := r.Cookie(ssoCookie); err == nil {
		browserState = c.Value
	}
	redirect, outcome, err := h.svc.Callback(r.Context(), q.Get("state"), browserState, q.Get("code"), q.Get("error"))
	// The cookie has done its job whatever the result.
	http.SetCookie(w, &http.Cookie{
		Name: ssoCookie, Value: "", Path: "/", MaxAge: -1,
		HttpOnly: true, Secure: secureRequest(r), SameSite: http.SameSiteLaxMode,
	})
	if err != nil {
		if errors.Is(err, authuc.ErrSSOBadState) {
			ssoError(w, http.StatusBadRequest, "login session expired or invalid, start again")
			return
		}
		log.Printf("sso: callback failed: %v", err)
		ssoError(w, http.StatusInternalServerError, "login failed")
		return
	}
	log.Printf("sso: login outcome=%s", outcome)
	noStore(w)
	http.Redirect(w, r, redirect, http.StatusFound)
}

func (h *ssoHandler) exchange(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Ticket string `json:"ticket"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxExchangeBody)).Decode(&in); err != nil || in.Ticket == "" {
		ssoError(w, http.StatusBadRequest, "ticket is required")
		return
	}
	token, err := h.svc.Exchange(in.Ticket)
	if err != nil {
		ssoError(w, http.StatusUnauthorized, "invalid or expired ticket")
		return
	}
	noStore(w)
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(token) // same body as POST /v1/auth/login
}

type authConfigSource interface {
	PasswordLoginMode() authuc.PasswordLoginMode
}

// RegisterAuthConfigRoute mounts the public GET /v1/auth/config that tells the login page which
// sign-in methods exist. It carries no secrets and no identity-provider details.
func RegisterAuthConfigRoute(router chi.Router, src authConfigSource, ssoEnabled bool) {
	router.Get("/v1/auth/config", func(w http.ResponseWriter, r *http.Request) {
		noStore(w)
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{
			"sso_enabled":    ssoEnabled,
			"password_login": src.PasswordLoginMode(),
		})
	})
}
