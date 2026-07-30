// Package rtspsafe guards ai-service's backend-direct RTSP capture path
// against SSRF: a DirectCamera's rtsp_url_template points at network
// locations an operator controls, so every capture must be validated
// against an explicit allowlist before ai-service dials it.
package rtspsafe

import (
	"errors"
	"net"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

var (
	ErrDisabled          = errors.New("direct RTSP capture is not enabled (RTSP_ALLOWED_CIDRS is empty)")
	ErrInvalidURL        = errors.New("invalid RTSP URL")
	ErrUnsupportedScheme = errors.New("unsupported scheme (only rtsp/rtsps allowed)")
	ErrPortNotAllowed    = errors.New("port not allowed")
	ErrResolveFailed     = errors.New("failed to resolve host")
	ErrNetworkNotAllowed = errors.New("resolved network is not in the allowed range")
)

// secretReferencePattern matches ${VAR}-style secret-binding placeholders.
var secretReferencePattern = regexp.MustCompile(`\$\{[A-Za-z_][A-Za-z0-9_]*\}`)

// HasPlaintextCredentials reports whether an rtsp(s):// URL embeds
// credentials that are not ${VAR} placeholders — i.e. a real
// username/password left in plaintext. Shared by the workflow draft
// validator (Camera tool nodes) and DirectCamera registration, since both
// enforce the same "never persist plaintext RTSP credentials" invariant.
func HasPlaintextCredentials(value string) bool {
	lower := strings.ToLower(strings.TrimSpace(value))
	schemeEnd := 0
	switch {
	case strings.HasPrefix(lower, "rtsp://"):
		schemeEnd = len("rtsp://")
	case strings.HasPrefix(lower, "rtsps://"):
		schemeEnd = len("rtsps://")
	default:
		return false
	}
	remainder := value[schemeEnd:]
	pathStart := strings.IndexByte(remainder, '/')
	authority := remainder
	if pathStart >= 0 {
		authority = remainder[:pathStart]
	}
	at := strings.LastIndexByte(authority, '@')
	if at < 0 {
		return false
	}
	credentials := authority[:at]
	plain := secretReferencePattern.ReplaceAllString(credentials, "")
	plain = strings.ReplaceAll(plain, ":", "")
	return plain != ""
}

// ParseCIDRs parses a comma-separated list of CIDRs (e.g. "192.168.0.0/16,10.0.0.0/8").
func ParseCIDRs(csv string) ([]net.IPNet, error) {
	var nets []net.IPNet
	for _, part := range strings.Split(csv, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		_, ipnet, err := net.ParseCIDR(part)
		if err != nil {
			return nil, err
		}
		nets = append(nets, *ipnet)
	}
	return nets, nil
}

// ParsePorts parses a comma-separated list of ports (e.g. "554,8554").
// An empty result means "no port restriction" — callers should default this
// list rather than leave it empty in production.
func ParsePorts(csv string) (map[string]bool, error) {
	ports := map[string]bool{}
	for _, part := range strings.Split(csv, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		if _, err := strconv.Atoi(part); err != nil {
			return nil, err
		}
		ports[part] = true
	}
	return ports, nil
}

// LookupIPFunc resolves a hostname to IPs; injectable so tests don't hit
// real DNS.
type LookupIPFunc func(host string) ([]net.IP, error)

func DefaultLookupIP(host string) ([]net.IP, error) {
	return net.LookupIP(host)
}

// CheckURL validates that rawURL is an rtsp(s) URL whose port is allowed and
// whose hostname resolves to at least one IP inside `allowed` and none of
// its accepted IPs are loopback/link-local. `allowed` empty means direct
// capture is disabled entirely (secure-by-default).
//
// Resolution happens fresh on every call (not cached) so a later DNS change
// can't silently widen access. Note this does not fully defend against
// DNS-rebinding between this check and ffmpeg's own separate resolution —
// ffmpeg re-resolves the hostname itself when it connects. Full protection
// would require connecting to the pre-validated IP directly; left as a
// known limitation given the operator-controlled, opt-in nature of
// DirectCamera registration.
func CheckURL(rawURL string, allowed []net.IPNet, allowedPorts map[string]bool, lookup LookupIPFunc) error {
	if len(allowed) == 0 {
		return ErrDisabled
	}
	u, err := url.Parse(rawURL)
	if err != nil {
		return ErrInvalidURL
	}
	switch u.Scheme {
	case "rtsp", "rtsps":
	default:
		return ErrUnsupportedScheme
	}
	host := u.Hostname()
	if host == "" {
		return ErrInvalidURL
	}
	port := u.Port()
	if port == "" {
		port = "554"
	}
	if len(allowedPorts) > 0 && !allowedPorts[port] {
		return ErrPortNotAllowed
	}

	ips, err := lookup(host)
	if err != nil || len(ips) == 0 {
		return ErrResolveFailed
	}
	for _, ip := range ips {
		if ip.IsLoopback() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
			continue
		}
		for _, n := range allowed {
			if n.Contains(ip) {
				return nil
			}
		}
	}
	return ErrNetworkNotAllowed
}
