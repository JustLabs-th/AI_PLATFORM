//go:build !linux

package quicksetup

import "os/exec"

// sandboxCommand is a no-op off Linux (local development); the harness's own
// restricted builtins and import allowlist still apply.
func sandboxCommand(*exec.Cmd) {}
