package main

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"io"
	"os"
	"path/filepath"
	"testing"

	"ai-service/pkg/edgebundle"
)

func TestPackSignedARM64PairAndRejectOverwrite(t *testing.T) {
	dir := t.TempDir()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	// Minimal valid ELF64 header: the packer checks architecture, not execution.
	elf := make([]byte, 64)
	copy(elf, []byte{0x7f, 'E', 'L', 'F', 2, 1, 1})
	binary.LittleEndian.PutUint16(elf[16:], 2)
	binary.LittleEndian.PutUint16(elf[18:], 183)
	binary.LittleEndian.PutUint32(elf[20:], 1)
	binary.LittleEndian.PutUint16(elf[52:], 64)
	agent, native := filepath.Join(dir, "agent"), filepath.Join(dir, "native")
	for _, path := range []string{agent, native} {
		if err = os.WriteFile(path, elf, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	bundle := filepath.Join(dir, "bundle.tar.gz")
	if err = pack(bundle, "1.9.42", "jetpack-6.2_test", agent, native, priv); err != nil {
		t.Fatal(err)
	}
	file, err := os.Open(bundle)
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	hash := sha256.New()
	if _, err = io.Copy(hash, file); err != nil {
		t.Fatal(err)
	}
	signature, err := os.ReadFile(bundle + ".sig")
	if err != nil {
		t.Fatal(err)
	}
	if err = edgebundle.Verify(pub, hash.Sum(nil), string(signature)); err != nil {
		t.Fatal(err)
	}
	if _, err = file.Seek(0, io.SeekStart); err != nil {
		t.Fatal(err)
	}
	if _, err = edgebundle.Inspect(file, nil); err != nil {
		t.Fatal(err)
	}
	if err = pack(bundle, "1.9.42", "jetpack-6.2_test", agent, native, priv); err == nil {
		t.Fatal("immutable bundle overwritten")
	}
	public := filepath.Join(dir, "public.txt")
	if err = os.WriteFile(public, []byte(base64.StdEncoding.EncodeToString(pub)), 0o644); err != nil {
		t.Fatal(err)
	}
	if err = run([]string{"verify", "--public-key", public, "--bundle", bundle, "--signature", bundle + ".sig"}); err != nil {
		t.Fatal(err)
	}
}
