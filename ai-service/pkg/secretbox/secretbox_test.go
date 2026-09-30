package secretbox

import (
	"bytes"
	"encoding/base64"
	"strings"
	"testing"
)

func testBox(t *testing.T, fill byte) *Box {
	t.Helper()
	box, err := New(bytes.Repeat([]byte{fill}, 32))
	if err != nil {
		t.Fatal(err)
	}
	return box
}

func TestSealOpenRoundTrip(t *testing.T) {
	box := testBox(t, 1)
	sealed, err := box.Seal([]byte(`{"IAM_SECRET":"s3cr3t"}`), []byte("aad"))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed, []byte("s3cr3t")) {
		t.Fatalf("sealed envelope contains the plaintext: %s", sealed)
	}
	if !IsSealed(sealed) {
		t.Fatal("IsSealed rejected a sealed envelope")
	}
	opened, err := box.Open(sealed, []byte("aad"))
	if err != nil || string(opened) != `{"IAM_SECRET":"s3cr3t"}` {
		t.Fatalf("round trip failed: %q %v", opened, err)
	}
}

func TestOpenRejectsWrongAADKeyAndTampering(t *testing.T) {
	box := testBox(t, 1)
	sealed, _ := box.Seal([]byte("value"), []byte("deployment-a"))
	if _, err := box.Open(sealed, []byte("deployment-b")); err == nil {
		t.Fatal("opened with the wrong aad (ciphertext moved between deployments)")
	}
	if _, err := testBox(t, 2).Open(sealed, []byte("deployment-a")); err == nil {
		t.Fatal("opened with the wrong key")
	}
	tampered := bytes.Replace(sealed, []byte(`"ct":"`), []byte(`"ct":"AA`), 1)
	if _, err := box.Open(tampered, []byte("deployment-a")); err == nil {
		t.Fatal("opened tampered ciphertext")
	}
}

func TestOpenReportsPlainJSONAsNotSealed(t *testing.T) {
	box := testBox(t, 1)
	for _, raw := range []string{`{}`, `{"KEY":"value"}`, `null`, ``} {
		if IsSealed([]byte(raw)) {
			t.Fatalf("IsSealed(%q) = true", raw)
		}
		if _, err := box.Open([]byte(raw), nil); err != ErrNotSealed {
			t.Fatalf("Open(%q) err = %v, want ErrNotSealed", raw, err)
		}
	}
}

func TestFromEnv(t *testing.T) {
	t.Setenv("TEST_SECRETBOX_KEY", "")
	if box, err := FromEnv("TEST_SECRETBOX_KEY"); box != nil || err != nil {
		t.Fatalf("unset key: box=%v err=%v", box, err)
	}
	t.Setenv("TEST_SECRETBOX_KEY", base64.StdEncoding.EncodeToString(make([]byte, 16)))
	if _, err := FromEnv("TEST_SECRETBOX_KEY"); err == nil || !strings.Contains(err.Error(), "32 bytes") {
		t.Fatalf("short key accepted: %v", err)
	}
	t.Setenv("TEST_SECRETBOX_KEY", "not base64!")
	if _, err := FromEnv("TEST_SECRETBOX_KEY"); err == nil || strings.Contains(err.Error(), "not base64!") {
		t.Fatalf("malformed key error must be returned without echoing the value: %v", err)
	}
	t.Setenv("TEST_SECRETBOX_KEY", base64.StdEncoding.EncodeToString(bytes.Repeat([]byte{7}, 32)))
	if box, err := FromEnv("TEST_SECRETBOX_KEY"); box == nil || err != nil {
		t.Fatalf("valid key rejected: %v", err)
	}
}
