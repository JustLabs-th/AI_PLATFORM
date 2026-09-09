package http

import (
	"net/http/httptest"
	"testing"
)

func TestReplaceMDNSHostCandidate(t *testing.T) {
	in := "candidate:1 1 udp 2113937151 browser-id.local 65362 typ host generation 0"
	want := "candidate:1 1 udp 2113937151 192.168.86.25 65362 typ host generation 0"
	if got := replaceMDNSHostCandidate(in, "192.168.86.25"); got != want {
		t.Fatalf("unexpected candidate: %q", got)
	}
}

func TestReplaceMDNSHostCandidateLeavesUnsafeInputsUntouched(t *testing.T) {
	tests := []struct {
		name, candidate, host string
	}{
		{"public candidate", "candidate:1 1 udp 1 203.0.113.2 5000 typ host", "192.168.86.25"},
		{"relay candidate", "candidate:1 1 udp 1 relay.local 5000 typ relay", "192.168.86.25"},
		{"invalid client host", "candidate:1 1 udp 1 browser.local 5000 typ host", "proxy.internal"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := replaceMDNSHostCandidate(tt.candidate, tt.host); got != tt.candidate {
				t.Fatalf("candidate changed: %q", got)
			}
		})
	}
}

func TestRequestClientHostPrefersForwardedAddress(t *testing.T) {
	r := httptest.NewRequest("POST", "/", nil)
	r.RemoteAddr = "10.0.0.10:1234"
	r.Header.Set("X-Forwarded-For", " 192.168.86.25, 10.0.0.2")
	if got := requestClientHost(r); got != "192.168.86.25" {
		t.Fatalf("unexpected client host: %q", got)
	}
}
