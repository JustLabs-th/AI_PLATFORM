package main

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
)

// HardwareInfo is the static identity of the device, reported with the
// heartbeat so the backend can show what hardware each Edge runs on. The
// values never change while the agent runs, so they are read once.
type HardwareInfo struct {
	Model  string `json:"model,omitempty"`
	Module string `json:"module,omitempty"`
	MAC    string `json:"mac,omitempty"`
	RAM    string `json:"ram,omitempty"`
	GPU    string `json:"gpu,omitempty"`
}

var (
	hardwareOnce  sync.Once
	hardwareCache *HardwareInfo
)

// CachedHardwareInfo reads the hardware once. It returns nil when nothing could
// be read (a non-Jetson host), so the heartbeat simply omits the field.
func CachedHardwareInfo() *HardwareInfo {
	hardwareOnce.Do(func() {
		info := readHardwareInfo("/proc", "/sys")
		if info != (HardwareInfo{}) {
			hardwareCache = &info
		}
	})
	return hardwareCache
}

// readHardwareInfo takes the procfs and sysfs roots so tests can use a fake tree.
func readHardwareInfo(procRoot, sysRoot string) HardwareInfo {
	info := HardwareInfo{}
	info.Model = readTrimmed(filepath.Join(procRoot, "device-tree", "model"))

	compatible := readTrimmedList(filepath.Join(procRoot, "device-tree", "compatible"))
	for _, entry := range compatible {
		// Module part number such as "nvidia,p3767-0000".
		if rest, ok := strings.CutPrefix(entry, "nvidia,p"); ok && isModulePart(rest) {
			info.Module = "p" + rest
			break
		}
	}
	if slices.Contains(compatible, "nvidia,tegra234") {
		info.GPU = "Orin (nvgpu)"
	}

	info.MAC = firstEthernetMAC(filepath.Join(sysRoot, "class", "net"))
	info.RAM = ramGB(filepath.Join(procRoot, "meminfo"))
	return info
}

func isModulePart(s string) bool {
	left, right, ok := strings.Cut(s, "-")
	if !ok || left == "" || right == "" {
		return false
	}
	for _, part := range []string{left, right} {
		if _, err := strconv.Atoi(part); err != nil {
			return false
		}
	}
	return true
}

func readTrimmed(path string) string {
	data, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	return strings.TrimSpace(strings.Trim(string(data), "\x00"))
}

// readTrimmedList splits a device-tree property of NUL-separated strings.
func readTrimmedList(path string) []string {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var out []string
	for _, part := range bytes.Split(data, []byte{0}) {
		if s := strings.TrimSpace(string(part)); s != "" {
			out = append(out, s)
		}
	}
	return out
}

// firstEthernetMAC returns the MAC of the first physical wired interface
// (eth*, en*), which is stable even while the cable is unplugged.
func firstEthernetMAC(netRoot string) string {
	entries, err := os.ReadDir(netRoot)
	if err != nil {
		return ""
	}
	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), "e") {
			names = append(names, entry.Name())
		}
	}
	sort.Strings(names)
	for _, name := range names {
		if mac := readTrimmed(filepath.Join(netRoot, name, "address")); mac != "" && mac != "00:00:00:00:00:00" {
			return mac
		}
	}
	return ""
}

// ramGB rounds MemTotal up to whole GB: the kernel reports about 7.4 GB usable
// on an 8 GB module, and the label operators know is "8GB".
func ramGB(meminfoPath string) string {
	for _, line := range strings.Split(readTrimmed(meminfoPath), "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 2 && fields[0] == "MemTotal:" {
			kb, err := strconv.ParseFloat(fields[1], 64)
			if err != nil || kb <= 0 {
				return ""
			}
			gb := int((kb + 1048575) / 1048576)
			return fmt.Sprintf("%dGB", gb)
		}
	}
	return ""
}
