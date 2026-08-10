package main

import (
	"crypto/tls"
	"net/http"
	"testing"
)

func clientTLSConfig(t *testing.T, client *Client) *tls.Config {
	t.Helper()
	transport, ok := client.http.Transport.(*http.Transport)
	if !ok || transport.TLSClientConfig == nil {
		t.Fatal("client has no TLS configuration")
	}
	return transport.TLSClientConfig
}

func TestClientVerifiesTLSByDefault(t *testing.T) {
	t.Setenv("EDGE_TLS_INSECURE", "")
	config := clientTLSConfig(t, NewClient("https://backend"))
	if config.InsecureSkipVerify {
		t.Fatal("TLS verification is disabled by default")
	}
	if config.MinVersion < tls.VersionTLS12 {
		t.Fatalf("minimum TLS version is too old: %d", config.MinVersion)
	}
}

func TestClientAllowsExplicitDevelopmentTLSOverride(t *testing.T) {
	t.Setenv("EDGE_TLS_INSECURE", "true")
	if !clientTLSConfig(t, NewClient("https://backend")).InsecureSkipVerify {
		t.Fatal("explicit development TLS override was ignored")
	}
}
