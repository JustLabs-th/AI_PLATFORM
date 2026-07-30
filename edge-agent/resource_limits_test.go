package main

import (
	"context"
	"os"
	"runtime"
	"testing"
	"time"
)

func TestEnforceMemoryLimit_DisabledWhenLimitIsZero(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	called := false
	enforceMemoryLimit(ctx, os.Getpid(), 0, func(int) { called = true })
	if called {
		t.Fatal("onExceeded must never fire when limitMB is 0 (disabled)")
	}
}

func TestEnforceMemoryLimit_NoopOnNonLinux(t *testing.T) {
	if runtime.GOOS == "linux" {
		t.Skip("this test only exercises the non-Linux no-op path")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
	defer cancel()
	called := false
	enforceMemoryLimit(ctx, os.Getpid(), 1, func(int) { called = true })
	if called {
		t.Fatal("enforceMemoryLimit must be a no-op on non-Linux platforms")
	}
}

func TestReadProcessRSSMB_UnknownPidErrors(t *testing.T) {
	// A PID that (almost certainly) never exists — /proc/<pid>/status must
	// fail to open rather than panic or silently return zero.
	if _, err := readProcessRSSMB(1 << 30); err == nil {
		t.Fatal("expected an error reading an unknown pid's status")
	}
}
