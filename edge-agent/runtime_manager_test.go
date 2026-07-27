package main

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"
)

func TestSafeRuntimeID(t *testing.T) {
	hash := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	got, err := safeRuntimeID("sha256:" + hash)
	if err != nil {
		t.Fatalf("safeRuntimeID returned error: %v", err)
	}
	if got != hash {
		t.Fatalf("safeRuntimeID = %q, want %q", got, hash)
	}

	if _, err := safeRuntimeID("../../etc"); err == nil {
		t.Fatal("safeRuntimeID accepted unsafe path")
	}
}

func TestVerifyLock(t *testing.T) {
	content := "numpy==2.4.1 --hash=sha256:abc\n"
	sum := sha256.Sum256([]byte(content))
	checksum := hex.EncodeToString(sum[:])

	if err := verifyLock(content, "sha256:"+checksum); err != nil {
		t.Fatalf("verifyLock returned error: %v", err)
	}
	if err := verifyLock(content+"changed", checksum); err == nil {
		t.Fatal("verifyLock accepted modified content")
	}
}
