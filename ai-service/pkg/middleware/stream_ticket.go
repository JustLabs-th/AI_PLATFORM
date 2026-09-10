package middleware

import (
	"ai-service/internal/domain"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"strings"
	"sync"
	"time"
)

var ErrInvalidStreamPath = errors.New("invalid stream path")

type streamTicket struct {
	claims    domain.TokenClaims
	path      string
	expiresAt time.Time
}

type StreamTicketManager struct {
	mu      sync.Mutex
	tickets map[string]streamTicket
	ttl     time.Duration
	now     func() time.Time
}

func NewStreamTicketManager(ttl time.Duration) *StreamTicketManager {
	return &StreamTicketManager{tickets: make(map[string]streamTicket), ttl: ttl, now: time.Now}
}

func (m *StreamTicketManager) Issue(claims *domain.TokenClaims, path string) (string, error) {
	if claims == nil || !isBrowserStreamPath(path) {
		return "", ErrInvalidStreamPath
	}
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	ticket := base64.RawURLEncoding.EncodeToString(raw)
	now := m.now()
	m.mu.Lock()
	defer m.mu.Unlock()
	for key, entry := range m.tickets {
		if !entry.expiresAt.After(now) {
			delete(m.tickets, key)
		}
	}
	m.tickets[ticket] = streamTicket{claims: *claims, path: path, expiresAt: now.Add(m.ttl)}
	return ticket, nil
}

func (m *StreamTicketManager) Consume(ticket, path string) (*domain.TokenClaims, bool) {
	if ticket == "" {
		return nil, false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	entry, ok := m.tickets[ticket]
	delete(m.tickets, ticket)
	if !ok || entry.path != path || !entry.expiresAt.After(m.now()) {
		return nil, false
	}
	claims := entry.claims
	return &claims, true
}

func isBrowserStreamPath(path string) bool {
	for _, prefix := range []string{"/v1/jobs/", "/v1/deployments/"} {
		if strings.HasPrefix(path, prefix) && strings.HasSuffix(path, "/stream") {
			id := strings.TrimSuffix(strings.TrimPrefix(path, prefix), "/stream")
			return id != "" && !strings.Contains(id, "/")
		}
	}
	return false
}
