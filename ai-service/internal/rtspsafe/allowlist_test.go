package rtspsafe

import (
	"errors"
	"net"
	"testing"
)

func fakeLookup(ips ...string) LookupIPFunc {
	return func(string) ([]net.IP, error) {
		out := make([]net.IP, len(ips))
		for i, s := range ips {
			out[i] = net.ParseIP(s)
		}
		return out, nil
	}
}

func mustCIDRs(t *testing.T, csv string) []net.IPNet {
	t.Helper()
	nets, err := ParseCIDRs(csv)
	if err != nil {
		t.Fatal(err)
	}
	return nets
}

func TestCheckURL_DisabledByDefault(t *testing.T) {
	err := CheckURL("rtsp://camera.local:554/stream", nil, nil, fakeLookup("192.168.1.10"))
	if !errors.Is(err, ErrDisabled) {
		t.Fatalf("expected ErrDisabled, got %v", err)
	}
}

func TestCheckURL_AllowsInRangeIP(t *testing.T) {
	allowed := mustCIDRs(t, "192.168.1.0/24")
	err := CheckURL("rtsp://camera.local:554/stream", allowed, nil, fakeLookup("192.168.1.10"))
	if err != nil {
		t.Fatalf("expected success, got %v", err)
	}
}

func TestCheckURL_RejectsOutOfRangeIP(t *testing.T) {
	allowed := mustCIDRs(t, "192.168.1.0/24")
	err := CheckURL("rtsp://camera.local:554/stream", allowed, nil, fakeLookup("10.0.0.5"))
	if !errors.Is(err, ErrNetworkNotAllowed) {
		t.Fatalf("expected ErrNetworkNotAllowed, got %v", err)
	}
}

func TestCheckURL_RejectsLoopbackEvenIfAllowlisted(t *testing.T) {
	// 127.0.0.0/8 deliberately included in the allowlist to prove loopback
	// is still rejected regardless.
	allowed := mustCIDRs(t, "127.0.0.0/8")
	err := CheckURL("rtsp://camera.local:554/stream", allowed, nil, fakeLookup("127.0.0.1"))
	if !errors.Is(err, ErrNetworkNotAllowed) {
		t.Fatalf("expected ErrNetworkNotAllowed (loopback never allowed), got %v", err)
	}
}

func TestCheckURL_RejectsLinkLocal(t *testing.T) {
	allowed := mustCIDRs(t, "169.254.0.0/16")
	err := CheckURL("rtsp://camera.local:554/stream", allowed, nil, fakeLookup("169.254.169.254"))
	if !errors.Is(err, ErrNetworkNotAllowed) {
		t.Fatalf("expected ErrNetworkNotAllowed (link-local/metadata never allowed), got %v", err)
	}
}

func TestCheckURL_RejectsUnsupportedScheme(t *testing.T) {
	allowed := mustCIDRs(t, "192.168.1.0/24")
	err := CheckURL("http://camera.local/stream", allowed, nil, fakeLookup("192.168.1.10"))
	if !errors.Is(err, ErrUnsupportedScheme) {
		t.Fatalf("expected ErrUnsupportedScheme, got %v", err)
	}
}

func TestCheckURL_AllowsRtsps(t *testing.T) {
	allowed := mustCIDRs(t, "192.168.1.0/24")
	err := CheckURL("rtsps://camera.local:554/stream", allowed, nil, fakeLookup("192.168.1.10"))
	if err != nil {
		t.Fatalf("expected rtsps to be allowed, got %v", err)
	}
}

func TestCheckURL_PortAllowlist(t *testing.T) {
	allowed := mustCIDRs(t, "192.168.1.0/24")
	ports, err := ParsePorts("554,8554")
	if err != nil {
		t.Fatal(err)
	}

	t.Run("allowed port", func(t *testing.T) {
		err := CheckURL("rtsp://camera.local:8554/stream", allowed, ports, fakeLookup("192.168.1.10"))
		if err != nil {
			t.Fatalf("expected success, got %v", err)
		}
	})
	t.Run("disallowed port", func(t *testing.T) {
		err := CheckURL("rtsp://camera.local:9999/stream", allowed, ports, fakeLookup("192.168.1.10"))
		if !errors.Is(err, ErrPortNotAllowed) {
			t.Fatalf("expected ErrPortNotAllowed, got %v", err)
		}
	})
	t.Run("default port 554 when omitted", func(t *testing.T) {
		err := CheckURL("rtsp://camera.local/stream", allowed, ports, fakeLookup("192.168.1.10"))
		if err != nil {
			t.Fatalf("expected default port 554 to be allowed, got %v", err)
		}
	})
}

func TestHasPlaintextCredentials(t *testing.T) {
	cases := []struct {
		name string
		url  string
		want bool
	}{
		{"no credentials", "rtsp://camera.local:554/stream", false},
		{"templated credentials", "rtsp://${USER}:${PASS}@camera.local:554/stream", false},
		{"plaintext credentials", "rtsp://admin:secret123@camera.local:554/stream", true},
		{"partially templated", "rtsp://admin:${PASS}@camera.local:554/stream", true},
		{"non-rtsp scheme ignored", "http://admin:secret@camera.local/stream", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := HasPlaintextCredentials(tc.url)
			if got != tc.want {
				t.Fatalf("HasPlaintextCredentials(%q) = %v, want %v", tc.url, got, tc.want)
			}
		})
	}
}
