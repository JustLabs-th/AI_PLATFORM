//go:build linux

package quicksetup

import (
	"os"
	"os/exec"
	"syscall"
)

// nobodyID is the conventional unprivileged uid/gid.
const nobodyID = 65534

// sandboxCommand runs the dry-run as nobody (when the service itself runs as
// root, as the ai-service container does) in its own process group, so the
// code under test cannot read the service's files or environment and a
// timeout kills everything it started.
func sandboxCommand(cmd *exec.Cmd) {
	attrs := &syscall.SysProcAttr{Setpgid: true, Pdeathsig: syscall.SIGKILL}
	if os.Geteuid() == 0 {
		attrs.Credential = &syscall.Credential{Uid: nobodyID, Gid: nobodyID, Groups: []uint32{}}
	}
	cmd.SysProcAttr = attrs
	cmd.Cancel = func() error {
		return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	}
}
