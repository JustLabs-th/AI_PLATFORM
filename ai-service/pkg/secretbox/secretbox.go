// Package secretbox seals small secret payloads with AES-256-GCM for storage
// at rest. The sealed form is a self-describing JSON envelope so it can live
// in a JSONB column next to legacy plaintext values and be told apart.
package secretbox

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strings"
)

const (
	envelopeVersion = 1
	algorithm       = "A256GCM"
)

// ErrNotSealed reports that a value is not a secretbox envelope.
var ErrNotSealed = errors.New("value is not a sealed envelope")

type envelope struct {
	Version    int    `json:"v"`
	Algorithm  string `json:"alg"`
	Nonce      string `json:"nonce"`
	Ciphertext string `json:"ct"`
}

// Box seals and opens payloads with one AES-256-GCM key.
type Box struct {
	aead cipher.AEAD
}

// New builds a Box from a 32-byte key.
func New(key []byte) (*Box, error) {
	if len(key) != 32 {
		return nil, fmt.Errorf("secretbox key must be 32 bytes, got %d", len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Box{aead: aead}, nil
}

// FromEnv reads a base64-encoded 32-byte key from the named variable. An
// unset or empty variable returns (nil, nil) so callers can run with the
// feature disabled; a malformed key is an error. Errors name the variable,
// never its value.
func FromEnv(name string) (*Box, error) {
	raw := strings.TrimSpace(os.Getenv(name))
	if raw == "" {
		return nil, nil
	}
	key, err := base64.StdEncoding.DecodeString(raw)
	if err != nil {
		return nil, fmt.Errorf("%s must be base64-encoded", name)
	}
	box, err := New(key)
	if err != nil {
		return nil, fmt.Errorf("%s must decode to exactly 32 bytes", name)
	}
	return box, nil
}

// Seal encrypts plaintext bound to aad and returns the JSON envelope.
func (b *Box) Seal(plaintext, aad []byte) ([]byte, error) {
	nonce := make([]byte, b.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return nil, fmt.Errorf("generate nonce: %w", err)
	}
	return json.Marshal(envelope{
		Version:    envelopeVersion,
		Algorithm:  algorithm,
		Nonce:      base64.StdEncoding.EncodeToString(nonce),
		Ciphertext: base64.StdEncoding.EncodeToString(b.aead.Seal(nil, nonce, plaintext, aad)),
	})
}

// Open decrypts an envelope produced by Seal with the same aad. It returns
// ErrNotSealed when data is not an envelope at all.
func (b *Box) Open(data, aad []byte) ([]byte, error) {
	if !IsSealed(data) {
		return nil, ErrNotSealed
	}
	var env envelope
	if err := json.Unmarshal(data, &env); err != nil {
		return nil, ErrNotSealed
	}
	if env.Version != envelopeVersion || env.Algorithm != algorithm {
		return nil, fmt.Errorf("unsupported envelope v=%d alg=%q", env.Version, env.Algorithm)
	}
	nonce, err := base64.StdEncoding.DecodeString(env.Nonce)
	if err != nil || len(nonce) != b.aead.NonceSize() {
		return nil, errors.New("malformed envelope nonce")
	}
	ciphertext, err := base64.StdEncoding.DecodeString(env.Ciphertext)
	if err != nil {
		return nil, errors.New("malformed envelope ciphertext")
	}
	plaintext, err := b.aead.Open(nil, nonce, ciphertext, aad)
	if err != nil {
		// Wrong key, wrong aad, or tampered data: never say which.
		return nil, errors.New("envelope authentication failed")
	}
	return plaintext, nil
}

// IsSealed reports whether data is a JSON object carrying an envelope version.
func IsSealed(data []byte) bool {
	var probe struct {
		Version    *int    `json:"v"`
		Ciphertext *string `json:"ct"`
	}
	if json.Unmarshal(data, &probe) != nil {
		return false
	}
	return probe.Version != nil && probe.Ciphertext != nil
}
