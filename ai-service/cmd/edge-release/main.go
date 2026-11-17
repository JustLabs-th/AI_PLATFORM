// edge-release builds and verifies offline-signed Agent/native release bundles.
package main

import (
	"archive/tar"
	"compress/gzip"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"debug/elf"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"ai-service/pkg/edgebundle"
)

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func writeNew(path string, data []byte, mode os.FileMode) error {
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, mode)
	if err != nil {
		return err
	}
	if _, err = file.Write(data); err != nil {
		file.Close()
		return err
	}
	if err = file.Sync(); err != nil {
		file.Close()
		return err
	}
	return file.Close()
}

func run(args []string) error {
	if len(args) == 0 {
		return errors.New("usage: edge-release keygen|pack|verify [options]")
	}
	flags := flag.NewFlagSet(args[0], flag.ContinueOnError)
	privatePath := flags.String("private-key", "", "offline PKCS8 private key path")
	publicPath := flags.String("public-key", "", "base64 public key path")
	agentPath := flags.String("agent", "", "signed-updater ARM64 Agent")
	nativePath := flags.String("native", "", "compatible ARM64 native ingest manager")
	version := flags.String("version", "", "release version")
	fingerprint := flags.String("fingerprint", "", "exact runtime fingerprint")
	output := flags.String("out", "", "bundle .tar.gz path")
	bundlePath := flags.String("bundle", "", "bundle to verify")
	signaturePath := flags.String("signature", "", "base64 signature sidecar")
	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	switch args[0] {
	case "keygen":
		if *privatePath == "" || *publicPath == "" {
			return errors.New("private-key and public-key paths required")
		}
		pub, priv, err := ed25519.GenerateKey(rand.Reader)
		if err != nil {
			return err
		}
		der, err := x509.MarshalPKCS8PrivateKey(priv)
		if err != nil {
			return err
		}
		if err = writeNew(*privatePath, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}), 0o600); err != nil {
			return err
		}
		if err = writeNew(*publicPath, []byte(base64.StdEncoding.EncodeToString(pub)+"\n"), 0o644); err != nil {
			return err
		}
		fmt.Println("public key ID:", edgebundle.KeyID(pub))
		return nil
	case "pack":
		if *privatePath == "" || *agentPath == "" || *nativePath == "" || *output == "" {
			return errors.New("private-key, agent, native and out required")
		}
		encoded, err := os.ReadFile(*privatePath)
		if err != nil {
			return err
		}
		block, _ := pem.Decode(encoded)
		if block == nil {
			return errors.New("expected PKCS8 PEM signing key")
		}
		key, err := x509.ParsePKCS8PrivateKey(block.Bytes)
		if err != nil {
			return errors.New("invalid signing key")
		}
		priv, ok := key.(ed25519.PrivateKey)
		if !ok {
			return errors.New("expected Ed25519 signing key")
		}
		return pack(*output, *version, *fingerprint, *agentPath, *nativePath, priv)
	case "verify":
		if *publicPath == "" || *bundlePath == "" || *signaturePath == "" {
			return errors.New("public-key, bundle and signature required")
		}
		pubBytes, err := os.ReadFile(*publicPath)
		if err != nil {
			return err
		}
		pub, err := edgebundle.PublicKey(string(pubBytes))
		if err != nil {
			return err
		}
		sig, err := os.ReadFile(*signaturePath)
		if err != nil {
			return err
		}
		file, err := os.Open(*bundlePath)
		if err != nil {
			return err
		}
		defer file.Close()
		hash := sha256.New()
		n, err := io.Copy(hash, io.LimitReader(file, edgebundle.MaxArchive+1))
		if err != nil {
			return err
		}
		if n > edgebundle.MaxArchive {
			return errors.New("bundle too large")
		}
		if err = edgebundle.Verify(pub, hash.Sum(nil), string(sig)); err != nil {
			return err
		}
		if _, err = file.Seek(0, io.SeekStart); err != nil {
			return err
		}
		manifest, err := edgebundle.Inspect(file, nil)
		if err != nil {
			return err
		}
		return json.NewEncoder(os.Stdout).Encode(manifest)
	default:
		return errors.New("unknown release command")
	}
}

func pack(output, version, fingerprint, agent, native string, key ed25519.PrivateKey) error {
	manifest := edgebundle.Manifest{SchemaVersion: 1, Version: version, Architecture: "arm64", Fingerprint: fingerprint, Files: map[string]string{}}
	paths := map[string]string{"edge-agent": agent, "ai-edge-ingest-manager": native}
	for name, path := range paths {
		binary, err := elf.Open(path)
		if err != nil {
			return errors.New("expected ARM64 ELF binaries")
		}
		valid := binary.Machine == elf.EM_AARCH64 && binary.Class == elf.ELFCLASS64
		if err = binary.Close(); err != nil {
			return err
		}
		if !valid {
			return errors.New("binary architecture is not ARM64")
		}
		file, err := os.Open(path)
		if err != nil {
			return err
		}
		hash := sha256.New()
		size, copyErr := io.Copy(hash, io.LimitReader(file, edgebundle.MaxFile+1))
		closeErr := file.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
		if size <= 0 || size > edgebundle.MaxFile {
			return errors.New("invalid binary size")
		}
		manifest.Files[name] = hex.EncodeToString(hash.Sum(nil))
	}
	if err := manifest.Validate(); err != nil {
		return err
	}
	file, err := os.OpenFile(output, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer file.Close()
	hash := sha256.New()
	gzipWriter := gzip.NewWriter(io.MultiWriter(file, hash))
	tarWriter := tar.NewWriter(gzipWriter)
	body, err := json.Marshal(manifest)
	if err != nil {
		return err
	}
	if err = tarWriter.WriteHeader(&tar.Header{Name: "manifest.json", Mode: 0o644, Size: int64(len(body)), Typeflag: tar.TypeReg}); err != nil {
		return err
	}
	if _, err = tarWriter.Write(body); err != nil {
		return err
	}
	for _, name := range []string{"edge-agent", "ai-edge-ingest-manager"} {
		input, err := os.Open(paths[name])
		if err != nil {
			return err
		}
		stat, err := input.Stat()
		if err != nil {
			input.Close()
			return err
		}
		if err = tarWriter.WriteHeader(&tar.Header{Name: name, Mode: 0o755, Size: stat.Size(), Typeflag: tar.TypeReg}); err != nil {
			input.Close()
			return err
		}
		_, copyErr := io.Copy(tarWriter, input)
		closeErr := input.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	if err = tarWriter.Close(); err != nil {
		return err
	}
	if err = gzipWriter.Close(); err != nil {
		return err
	}
	if err = file.Sync(); err != nil {
		return err
	}
	if stat, err := file.Stat(); err != nil || stat.Size() > edgebundle.MaxArchive {
		return errors.New("invalid archive size")
	}
	signature := base64.StdEncoding.EncodeToString(ed25519.Sign(key, hash.Sum(nil)))
	if err = writeNew(output+".sig", []byte(signature+"\n"), 0o644); err != nil {
		return err
	}
	if err = writeNew(output+".sha256", []byte(hex.EncodeToString(hash.Sum(nil))+"  "+filepath.Base(output)+"\n"), 0o644); err != nil {
		return err
	}
	pub := key.Public().(ed25519.PublicKey)
	if err = writeNew(output+".public-key", []byte(strings.TrimSpace(base64.StdEncoding.EncodeToString(pub))+"\n"), 0o644); err != nil {
		return err
	}
	fmt.Println("signed release:", manifest.Version, "key ID:", edgebundle.KeyID(pub))
	return nil
}
