package storage

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

func TestPublicEndpoint(t *testing.T) {
	for _, tc := range []struct {
		input, host     string
		secure, invalid bool
	}{
		{"objects.example.test:9000", "objects.example.test:9000", false, false},
		{"https://objects.example.test/", "objects.example.test", true, false},
		{"http://objects.example.test:9000", "objects.example.test:9000", false, false},
		{"https://objects.example.test/prefix", "", false, true},
		{"https://user:secret@objects.example.test", "", false, true},
		{"https://objects.example.test?token=value", "", false, true},
		{"ftp://objects.example.test", "", false, true},
	} {
		host, secure, err := parsePublicEndpoint(tc.input, false)
		if (err != nil) != tc.invalid || host != tc.host || secure != tc.secure {
			t.Fatal("unexpected public endpoint handling")
		}
	}
}

func TestPresignedURLUsesExternalTLSAndEscapesKey(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }))
	defer server.Close()
	s, err := NewS3WithPublicEndpoint(strings.TrimPrefix(server.URL, "http://"), "test-access", "test-secret", "private-bucket", false, "https://objects.example.test")
	if err != nil {
		t.Fatal(err)
	}
	key := "models/job/a b+#?.pt"
	signed, err := s.PresignedGetURL(context.Background(), "private-bucket", key, 3600)
	if err != nil {
		t.Fatal("signing failed")
	}
	u, err := url.Parse(signed)
	if err != nil || u.Scheme != "https" || u.Host != "objects.example.test" || u.Path != "/private-bucket/"+key || u.Query().Get("X-Amz-Signature") == "" || u.Query().Get("X-Amz-Expires") != "3600" {
		t.Fatal("signed URL did not preserve external origin, key, signature and TTL")
	}
}

// Run only against a disposable MinIO instance. No production defaults.
func TestPrivateBucketIntegration(t *testing.T) {
	endpoint := os.Getenv("MINIO_TEST_ENDPOINT")
	if endpoint == "" {
		t.Skip("set MINIO_TEST_ENDPOINT for disposable MinIO integration")
	}
	ctx := context.Background()
	s, err := NewS3(endpoint, os.Getenv("MINIO_TEST_ACCESS_KEY"), os.Getenv("MINIO_TEST_SECRET_KEY"), "qc-private-test", false)
	if err != nil {
		t.Fatal("connect to test MinIO failed")
	}
	key := "models/job/fixture +#.pt"
	if err := s.PutObject(ctx, s.bucket, key, []byte("fixture"), "application/octet-stream"); err != nil {
		t.Fatal(err)
	}
	unsigned := &url.URL{Scheme: "http", Host: endpoint, Path: "/" + s.bucket + "/" + key}
	check := func(target string, want int) {
		t.Helper()
		resp, err := http.Get(target)
		if err != nil {
			t.Fatal("object request failed")
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		if resp.StatusCode != want {
			t.Fatalf("object status = %d, want %d", resp.StatusCode, want)
		}
		if want == 200 && string(body) != "fixture" {
			t.Fatal("object bytes differ")
		}
	}
	// Demonstrate the old exposure, then revoke it as `mc anonymous set none` does.
	policy := `{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":["*"]},"Action":["s3:GetObject"],"Resource":["arn:aws:s3:::qc-private-test/*"]}]}`
	if err := s.client.SetBucketPolicy(ctx, s.bucket, policy); err != nil {
		t.Fatal(err)
	}
	check(unsigned.String(), 200)
	if err := s.client.SetBucketPolicy(ctx, s.bucket, ""); err != nil {
		t.Fatal(err)
	}
	check(unsigned.String(), 403)
	signed, err := s.PresignedGetURL(ctx, s.bucket, key, 3600)
	if err != nil {
		t.Fatal("signing failed")
	}
	check(signed, 200)
	u, _ := url.Parse(signed)
	u.Path += "-tampered"
	check(u.String(), 403)
	expiring, err := s.PresignedGetURL(ctx, s.bucket, key, 1)
	if err != nil {
		t.Fatal("signing failed")
	}
	time.Sleep(2 * time.Second)
	check(expiring, 403)
}
