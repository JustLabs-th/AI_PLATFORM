package quicksetup

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"time"
)

// ConnectionResult is the outcome of CheckConnection. It carries a status and a short, fixed
// explanation, never the response body or the key.
type ConnectionResult struct {
	OK      bool   `json:"ok"`
	Status  int    `json:"status,omitempty"`
	Message string `json:"message"`
}

// CheckConnection asks the generation server for its model list with the configured key, so an
// administrator can tell a wrong address or a rejected key before anyone generates code.
func (uc *UseCase) CheckConnection(ctx context.Context) ConnectionResult {
	cfg := uc.runtime(ctx)
	if cfg.BaseURL == "" {
		return ConnectionResult{Message: "No base URL is configured."}
	}
	if cfg.Timeout <= 0 {
		cfg.Timeout = 15 * time.Second
	}
	ctx, cancel := context.WithTimeout(ctx, cfg.Timeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, cfg.BaseURL+"/models", nil)
	if err != nil {
		return ConnectionResult{Message: "The base URL is not valid."}
	}
	if cfg.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.APIKey)
	}
	resp, err := uc.client.Do(req)
	if err != nil {
		// The error text names the host and the failure (DNS, TLS, refused); it never carries the key.
		return ConnectionResult{Message: fmt.Sprintf("Cannot reach the server: %v", err)}
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1<<20))
	switch {
	case resp.StatusCode == http.StatusOK:
		return ConnectionResult{OK: true, Status: resp.StatusCode, Message: "Connected. The server accepted the key."}
	case resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden:
		return ConnectionResult{Status: resp.StatusCode, Message: "The server rejected the API key."}
	default:
		return ConnectionResult{Status: resp.StatusCode, Message: fmt.Sprintf("The server answered with status %d.", resp.StatusCode)}
	}
}
