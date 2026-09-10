package main

import (
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// SyncModel downloads the model file described by info into cfg.ModelDir.
// After a successful download it updates the "current" symlink and version file.
func SyncModel(cfg *Config, info *ModelInfo) error {
	if err := os.MkdirAll(cfg.ModelDir, 0755); err != nil {
		return fmt.Errorf("mkdir model dir: %w", err)
	}

	// pick URL based on device type
	downloadURL := info.DownloadURL
	ext := ".pt"
	if cfg.DeviceType == "mobile" && info.OnnxURL != "" {
		downloadURL = info.OnnxURL
		ext = ".onnx"
	}
	if downloadURL == "" {
		return fmt.Errorf("no download URL for version %d", info.VersionNum)
	}

	dest := filepath.Join(cfg.ModelDir, fmt.Sprintf("model_v%d%s", info.VersionNum, ext))

	// skip if already downloaded
	if _, err := os.Stat(dest); err == nil {
		log.Printf("[model] v%d already on disk, updating symlink", info.VersionNum)
		return swapCurrent(cfg.ModelDir, dest)
	}

	log.Printf("[model] downloading v%d", info.VersionNum)
	if err := download(downloadURL, dest); err != nil {
		return fmt.Errorf("download v%d: %w", info.VersionNum, err)
	}
	log.Printf("[model] v%d downloaded → %s", info.VersionNum, dest)

	return swapCurrent(cfg.ModelDir, dest)
}

// LocalVersion reads the persisted version number from MODEL_DIR/version.txt.
// Returns 0 if the file doesn't exist yet.
func LocalVersion(modelDir string) int {
	data, err := os.ReadFile(filepath.Join(modelDir, "version.txt"))
	if err != nil {
		return 0
	}
	v, _ := strconv.Atoi(strings.TrimSpace(string(data)))
	return v
}

// swapCurrent atomically updates MODEL_DIR/current.{ext} symlink and version.txt.
func swapCurrent(modelDir, newFile string) error {
	ext := filepath.Ext(newFile)
	link := filepath.Join(modelDir, "current"+ext)

	// remove old symlink / file
	os.Remove(link)
	if err := os.Symlink(newFile, link); err != nil {
		// symlink may not be supported (Windows without dev mode) — just copy
		if err2 := copyFile(newFile, link); err2 != nil {
			return fmt.Errorf("swap current: %w", err2)
		}
	}

	versionNum := extractVersionNum(newFile)
	versionFile := filepath.Join(modelDir, "version.txt")
	if err := os.WriteFile(versionFile, []byte(strconv.Itoa(versionNum)), 0644); err != nil {
		return fmt.Errorf("write version.txt: %w", err)
	}
	log.Printf("[model] current → %s (v%d)", link, versionNum)
	return nil
}

// download fetches url to dest, writing via a temp file first.
func download(downloadURL, dest string) error {
	client := &http.Client{Timeout: 10 * time.Minute}
	resp, err := client.Get(downloadURL)
	if err != nil {
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			return fmt.Errorf("object download failed: %w", urlErr.Err)
		}
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}

	tmp := dest + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	defer os.Remove(tmp)

	if _, err := io.Copy(f, resp.Body); err != nil {
		f.Close()
		return err
	}
	f.Close()
	return os.Rename(tmp, dest)
}

func copyFile(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

// extractVersionNum parses "model_v5.pt" → 5.
func extractVersionNum(path string) int {
	base := filepath.Base(path)
	base = strings.TrimPrefix(base, "model_v")
	base = strings.SplitN(base, ".", 2)[0]
	v, _ := strconv.Atoi(base)
	return v
}
