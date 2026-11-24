// Package oidcclient is the OpenID Connect relying party used for SSO (ADR 011).
// It speaks to the identity provider and verifies what comes back; it knows nothing about
// platform users. TLS verification is never disabled: a private CA is added to the system pool.
package oidcclient

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net/http"
	"os"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"ai-service/internal/domain"
)

type Config struct {
	IssuerURL    string
	ClientID     string
	ClientSecret string
	RedirectURL  string
	CAFile       string // optional PEM bundle
}

type Client struct {
	cfg  Config
	http *http.Client

	mu       sync.Mutex
	provider *oidc.Provider
}

// New prepares a client. It performs no network I/O, so the service starts even while the
// identity provider is down; discovery happens on first use and is retried until it succeeds.
func New(cfg Config) (*Client, error) {
	pool, err := x509.SystemCertPool()
	if err != nil || pool == nil {
		pool = x509.NewCertPool()
	}
	if cfg.CAFile != "" {
		pem, err := os.ReadFile(cfg.CAFile)
		if err != nil {
			return nil, errors.New("oidc: cannot read CA file")
		}
		if !pool.AppendCertsFromPEM(pem) {
			return nil, errors.New("oidc: CA file contains no certificate")
		}
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.TLSClientConfig = &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}
	return &Client{cfg: cfg, http: &http.Client{Transport: transport, Timeout: 15 * time.Second}}, nil
}

func (c *Client) ctx(ctx context.Context) context.Context { return oidc.ClientContext(ctx, c.http) }

func (c *Client) discover(ctx context.Context) (*oidc.Provider, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.provider != nil {
		return c.provider, nil
	}
	p, err := oidc.NewProvider(c.ctx(ctx), c.cfg.IssuerURL)
	if err != nil {
		return nil, fmt.Errorf("oidc discovery failed: %w", err)
	}
	c.provider = p
	return p, nil
}

func (c *Client) oauth(p *oidc.Provider) *oauth2.Config {
	return &oauth2.Config{
		ClientID:     c.cfg.ClientID,
		ClientSecret: c.cfg.ClientSecret,
		Endpoint:     p.Endpoint(),
		RedirectURL:  c.cfg.RedirectURL,
		Scopes:       []string{oidc.ScopeOpenID, "profile"},
	}
}

// AuthURL builds the authorization request: Authorization Code with PKCE (S256), state and nonce.
func (c *Client) AuthURL(ctx context.Context, state, nonce, verifier string) (string, error) {
	p, err := c.discover(ctx)
	if err != nil {
		return "", err
	}
	return c.oauth(p).AuthCodeURL(state, oidc.Nonce(nonce), oauth2.S256ChallengeOption(verifier)), nil
}

// Complete redeems the code and verifies both tokens: signature against the issuer's keys, issuer,
// expiry, audience/authorized party, and the ID token nonce. Realm roles are read from the verified
// access token because Keycloak does not put them in the ID token.
func (c *Client) Complete(ctx context.Context, code, verifier, nonce string) (*domain.SSOIdentity, error) {
	p, err := c.discover(ctx)
	if err != nil {
		return nil, err
	}
	cctx := c.ctx(ctx)
	tok, err := c.oauth(p).Exchange(cctx, code, oauth2.VerifierOption(verifier))
	if err != nil {
		return nil, fmt.Errorf("oidc code exchange failed: %w", err)
	}
	rawID, _ := tok.Extra("id_token").(string)
	if rawID == "" || tok.AccessToken == "" {
		return nil, errors.New("oidc response lacks an id_token or access_token")
	}

	idToken, err := p.Verifier(&oidc.Config{ClientID: c.cfg.ClientID}).Verify(cctx, rawID)
	if err != nil {
		return nil, fmt.Errorf("id token rejected: %w", err)
	}
	if nonce == "" || idToken.Nonce != nonce {
		return nil, errors.New("id token nonce mismatch")
	}
	// The access token is a JWT signed by the same realm keys; its audience is not the client id.
	accessToken, err := p.Verifier(&oidc.Config{SkipClientIDCheck: true}).Verify(cctx, tok.AccessToken)
	if err != nil {
		return nil, fmt.Errorf("access token rejected: %w", err)
	}
	if accessToken.Subject != idToken.Subject || idToken.Subject == "" {
		return nil, errors.New("access and id tokens belong to different subjects")
	}

	var idClaims, atClaims map[string]any
	if err := idToken.Claims(&idClaims); err != nil {
		return nil, errors.New("id token claims unreadable")
	}
	if err := accessToken.Claims(&atClaims); err != nil {
		return nil, errors.New("access token claims unreadable")
	}
	if !forThisClient(atClaims, accessToken.Audience, c.cfg.ClientID) {
		return nil, errors.New("access token was not issued to this client")
	}

	claims := make(map[string]any, len(atClaims)+len(idClaims))
	for k, v := range atClaims {
		claims[k] = v
	}
	for k, v := range idClaims {
		claims[k] = v
	}
	return &domain.SSOIdentity{Subject: idToken.Subject, Claims: claims, Roles: realmRoles(atClaims)}, nil
}

func forThisClient(claims map[string]any, audience []string, clientID string) bool {
	if azp, _ := claims["azp"].(string); azp == clientID {
		return true
	}
	for _, a := range audience {
		if a == clientID {
			return true
		}
	}
	return false
}

func realmRoles(accessClaims map[string]any) []string {
	access, _ := accessClaims["realm_access"].(map[string]any)
	list, _ := access["roles"].([]any)
	roles := make([]string, 0, len(list))
	for _, r := range list {
		if s, ok := r.(string); ok && s != "" {
			roles = append(roles, s)
		}
	}
	return roles
}
