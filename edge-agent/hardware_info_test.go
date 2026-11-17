package main

import (
	"os"
	"path/filepath"
	"testing"
)

func writeFakeFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestReadHardwareInfoFromJetsonTree(t *testing.T) {
	root := t.TempDir()
	proc, sys := filepath.Join(root, "proc"), filepath.Join(root, "sys")
	// Device-tree strings are NUL-terminated / NUL-separated.
	writeFakeFile(t, filepath.Join(proc, "device-tree", "model"), "ASUS PE1100N/ORIN NX 16G/JONXS-IM-A 16G\x00")
	writeFakeFile(t, filepath.Join(proc, "device-tree", "compatible"),
		"asus,pe1100n\x00nvidia,p3767-0000\x00nvidia,tegra234\x00")
	writeFakeFile(t, filepath.Join(proc, "meminfo"), "MemTotal:       15703296 kB\nMemFree:  1 kB\n")
	writeFakeFile(t, filepath.Join(sys, "class", "net", "l4tbr0", "address"), "3a:00:00:00:00:01\n")
	writeFakeFile(t, filepath.Join(sys, "class", "net", "eth0", "address"), "4c:bb:47:28:02:7c\n")

	got := readHardwareInfo(proc, sys)
	want := HardwareInfo{
		Model: "ASUS PE1100N/ORIN NX 16G/JONXS-IM-A 16G", Module: "p3767-0000",
		MAC: "4c:bb:47:28:02:7c", RAM: "15GB", GPU: "Orin (nvgpu)",
	}
	if got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestRAMRoundsUpToTheLabelledSize(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "meminfo")
	// An 8 GB Orin Nano reports about 7.4 GB usable; it must read as 8GB, not 7GB.
	writeFakeFile(t, path, "MemTotal:        7761000 kB\n")
	if got := ramGB(path); got != "8GB" {
		t.Fatalf("ramGB = %q, want 8GB", got)
	}
}

// A host with none of these files (a laptop, a container) must produce an empty
// result instead of failing the heartbeat that carries it.
func TestReadHardwareInfoMissingFilesIsEmpty(t *testing.T) {
	root := t.TempDir()
	if got := readHardwareInfo(filepath.Join(root, "proc"), filepath.Join(root, "sys")); got != (HardwareInfo{}) {
		t.Fatalf("expected empty info, got %+v", got)
	}
}

func TestFirstEthernetMACSkipsZeroAndVirtualInterfaces(t *testing.T) {
	sys := t.TempDir()
	writeFakeFile(t, filepath.Join(sys, "usb0", "address"), "aa:aa:aa:aa:aa:aa\n")
	writeFakeFile(t, filepath.Join(sys, "eth0", "address"), "00:00:00:00:00:00\n")
	writeFakeFile(t, filepath.Join(sys, "eth1", "address"), "4c:bb:47:28:02:7c\n")
	if got := firstEthernetMAC(sys); got != "4c:bb:47:28:02:7c" {
		t.Fatalf("got %q, want the eth1 MAC", got)
	}
}
