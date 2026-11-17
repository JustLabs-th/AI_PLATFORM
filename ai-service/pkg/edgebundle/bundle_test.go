package edgebundle

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"testing"
)

func sample(t *testing.T, extra *tar.Header) []byte {
	t.Helper()
	agent, native := []byte("agent executable"), []byte("native executable")
	a, n := sha256.Sum256(agent), sha256.Sum256(native)
	m := Manifest{SchemaVersion: 1, Version: "1.9.42", Architecture: "arm64", Fingerprint: "jetpack-6.2_test",
		Files: map[string]string{"edge-agent": hex.EncodeToString(a[:]), "ai-edge-ingest-manager": hex.EncodeToString(n[:])}}
	body, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	var buffer bytes.Buffer
	gz := gzip.NewWriter(&buffer)
	writer := tar.NewWriter(gz)
	for _, entry := range []struct {
		name string
		body []byte
	}{{"manifest.json", body}, {"edge-agent", agent}, {"ai-edge-ingest-manager", native}} {
		if err := writer.WriteHeader(&tar.Header{Name: entry.name, Mode: 0o755, Typeflag: tar.TypeReg, Size: int64(len(entry.body))}); err != nil {
			t.Fatal(err)
		}
		if _, err := writer.Write(entry.body); err != nil {
			t.Fatal(err)
		}
	}
	if extra != nil {
		if err := writer.WriteHeader(extra); err != nil {
			t.Fatal(err)
		}
		if extra.Size > 0 {
			if _, err := writer.Write([]byte("x")); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestArchiveContractAndSignature(t *testing.T) {
	data := sample(t, nil)
	manifest, err := Inspect(bytes.NewReader(data), nil)
	if err != nil || manifest.Version != "1.9.42" {
		t.Fatalf("valid bundle rejected: %v", err)
	}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(data)
	signature := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, digest[:]))
	if err := Verify(pub, digest[:], signature); err != nil {
		t.Fatal(err)
	}
	digest[0] ^= 1
	if Verify(pub, digest[:], signature) == nil {
		t.Fatal("tampered archive accepted")
	}
	other, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	digest = sha256.Sum256(data)
	if Verify(other, digest[:], signature) == nil {
		t.Fatal("another signing key accepted")
	}
}

func TestUnsafeArchiveEntriesRejected(t *testing.T) {
	for _, header := range []tar.Header{
		{Name: "../escape", Typeflag: tar.TypeReg, Size: 1},
		{Name: "/absolute", Typeflag: tar.TypeReg, Size: 1},
		{Name: "edge-agent", Typeflag: tar.TypeReg, Size: 1},
		{Name: "link", Typeflag: tar.TypeSymlink, Linkname: "/usr/local/bin/edge-agent"},
	} {
		t.Run(header.Name, func(t *testing.T) {
			if _, err := Inspect(bytes.NewReader(sample(t, &header)), nil); err == nil {
				t.Fatal("unsafe entry accepted")
			}
		})
	}
}

func TestVersionOrdering(t *testing.T) {
	for _, test := range []struct {
		a, b string
		want int
	}{{"1.9.42", "1.9.9", 1}, {"1.9.42", "1.10.0", -1}, {"1.9.42", "1.9.42", 0}} {
		got, err := Compare(test.a, test.b)
		if err != nil || got != test.want {
			t.Fatalf("compare %+v: %d %v", test, got, err)
		}
	}
	if _, err := Compare("9999999999999999999999.0.0", "1.0.0"); err == nil {
		t.Fatal("unbounded version accepted")
	}
}
