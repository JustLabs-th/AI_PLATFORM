package main

import (
	"bufio"
	"context"
	"fmt"
	"os"
	"runtime"
	"strconv"
	"strings"
	"time"
)

const resourceCheckInterval = 5 * time.Second

// enforceMemoryLimit polls pid's resident memory every resourceCheckInterval
// and calls onExceeded (once) the first time it goes over limitMB. Linux-only
// (reads /proc/<pid>/status) — the production Edge target (see Dockerfile);
// a no-op everywhere else, including this repo's Windows dev loop, since a
// resource limit is a safety net, not a portability requirement. Returns
// when ctx is done, the limit is hit, or the process can no longer be read
// (already exited — nothing left to enforce).
func enforceMemoryLimit(ctx context.Context, pid int, limitMB int, onExceeded func(usedMB int)) {
	if limitMB <= 0 || runtime.GOOS != "linux" {
		return
	}
	ticker := time.NewTicker(resourceCheckInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			usedMB, err := readProcessRSSMB(pid)
			if err != nil {
				return
			}
			if usedMB > limitMB {
				onExceeded(usedMB)
				return
			}
		}
	}
}

// readProcessRSSMB reads VmRSS (kilobytes) from /proc/<pid>/status and
// returns it rounded down to whole megabytes.
func readProcessRSSMB(pid int) (int, error) {
	f, err := os.Open(fmt.Sprintf("/proc/%d/status", pid))
	if err != nil {
		return 0, err
	}
	defer f.Close()
	scanner := bufio.NewScanner(f)
	for scanner.Scan() {
		line := scanner.Text()
		if !strings.HasPrefix(line, "VmRSS:") {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 2 {
			return 0, fmt.Errorf("unexpected VmRSS line: %q", line)
		}
		kb, err := strconv.Atoi(fields[1])
		if err != nil {
			return 0, fmt.Errorf("parse VmRSS: %w", err)
		}
		return kb / 1024, nil
	}
	return 0, fmt.Errorf("VmRSS not found in /proc/%d/status", pid)
}
