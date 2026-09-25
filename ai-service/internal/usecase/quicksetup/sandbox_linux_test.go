//go:build linux

package quicksetup

import (
	"context"
	"os"
	"os/exec"
	"strings"
	"testing"
)

func TestSandboxDropsRootToNobody(t *testing.T) {
	if os.Geteuid() != 0 {
		t.Skip("the uid drop only applies when the service runs as root")
	}
	cmd := exec.CommandContext(context.Background(), testPython(t), "-c", "import os; print(os.geteuid(), os.getegid(), os.access('/root', os.R_OK))")
	sandboxCommand(cmd)
	out, err := cmd.Output()
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(out)) != "65534 65534 False" {
		t.Fatalf("dry-run process kept privileges: %q", out)
	}
}

func TestDryRunEnforcesResourceLimits(t *testing.T) {
	runner := &dryRunner{python: testPython(t)}
	lc := buildContext(t, sizemarkDraft, sizemarkResolver(t))

	memory := runner.run(context.Background(), "def main(event):\n    data = 'x' * 900000000\n    return None", lc, nil)
	if !strings.Contains(memory.failure, "MemoryError") {
		t.Fatalf("memory limit not enforced: %+v", memory)
	}

	cpu := runner.run(context.Background(), "def main(event):\n    total = sum(i for i in range(10 ** 10))\n    return None", lc, nil)
	if !strings.Contains(cpu.failure, "CPU or memory limit") && !strings.Contains(cpu.failure, "did not finish") {
		t.Fatalf("CPU limit not enforced: %+v", cpu)
	}
}
