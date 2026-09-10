package middleware

import (
	"bytes"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const maxAuthBodyBytes = 64 << 10

type rateWindow struct {
	count int
	start time.Time
}

type AuthRateLimiter struct {
	mu               sync.Mutex
	requests         map[string]rateWindow
	perIPLimit       int
	perEmployeeLimit int
	window           time.Duration
	now              func() time.Time
	lastCleanup      time.Time
}

func NewAuthRateLimiter(perIPLimit, perEmployeeLimit int, window time.Duration) *AuthRateLimiter {
	return &AuthRateLimiter{
		requests:         make(map[string]rateWindow),
		perIPLimit:       perIPLimit,
		perEmployeeLimit: perEmployeeLimit,
		window:           window,
		now:              time.Now,
	}
}

func (l *AuthRateLimiter) Handler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/v1/auth/") {
			next.ServeHTTP(w, r)
			return
		}

		keys := []struct {
			key   string
			limit int
		}{{key: "ip:" + remoteIP(r.RemoteAddr), limit: l.perIPLimit}}

		if r.URL.Path == "/v1/auth/login" && r.Method == http.MethodPost {
			employeeID, ok := readEmployeeID(w, r)
			if !ok {
				return
			}
			if employeeID != "" {
				keys = append(keys, struct {
					key   string
					limit int
				}{key: "employee:" + strings.ToLower(employeeID), limit: l.perEmployeeLimit})
			}
		}

		for _, item := range keys {
			if item.limit > 0 && !l.allow(item.key, item.limit) {
				w.Header().Set("Content-Type", "application/json")
				w.Header().Set("Retry-After", strconv.Itoa(int(l.window.Seconds())))
				w.WriteHeader(http.StatusTooManyRequests)
				_, _ = w.Write([]byte(`{"error":"too many authentication attempts"}`))
				return
			}
		}

		next.ServeHTTP(w, r)
	})
}

func (l *AuthRateLimiter) allow(key string, limit int) bool {
	now := l.now()
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.lastCleanup.IsZero() || now.Sub(l.lastCleanup) >= l.window {
		for existingKey, entry := range l.requests {
			if now.Sub(entry.start) >= l.window {
				delete(l.requests, existingKey)
			}
		}
		l.lastCleanup = now
	}

	entry := l.requests[key]
	if entry.start.IsZero() || now.Sub(entry.start) >= l.window {
		l.requests[key] = rateWindow{count: 1, start: now}
		return true
	}
	if entry.count >= limit {
		return false
	}
	entry.count++
	l.requests[key] = entry
	return true
}

func readEmployeeID(w http.ResponseWriter, r *http.Request) (string, bool) {
	if r.Body == nil {
		return "", true
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, maxAuthBodyBytes+1))
	if err != nil {
		http.Error(w, "failed to read request", http.StatusBadRequest)
		return "", false
	}
	r.Body = io.NopCloser(bytes.NewReader(body))
	if len(body) > maxAuthBodyBytes {
		http.Error(w, "request too large", http.StatusRequestEntityTooLarge)
		return "", false
	}
	var input struct {
		EmployeeID string `json:"employee_id"`
	}
	if err := json.Unmarshal(body, &input); err != nil {
		return "", true
	}
	return strings.TrimSpace(input.EmployeeID), true
}

func remoteIP(remoteAddr string) string {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err == nil {
		return host
	}
	return remoteAddr
}
