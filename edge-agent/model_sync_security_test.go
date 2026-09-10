package main

import (
	"path/filepath"
	"strings"
	"testing"
)

func TestDownloadErrorDoesNotExposeSignedURL(t *testing.T) {
	err := download("invalid-scheme://objects.example.test/model?X-Amz-Signature=private-test-signature", filepath.Join(t.TempDir(), "model.pt"))
	if err == nil {
		t.Fatal("expected transport failure")
	}
	for _, secret := range []string{"private-test-signature", "objects.example.test", "X-Amz-Signature"} {
		if strings.Contains(err.Error(), secret) {
			t.Fatal("download error exposes signed URL")
		}
	}
}
