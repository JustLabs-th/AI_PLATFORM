package main

import (
	_ "embed"
	"os"
	"path/filepath"
)

//go:embed python_tools/__init__.py
var pythonToolsInitPy []byte

//go:embed python_tools/tools.py
var pythonToolsToolsPy []byte

// extractPythonTools writes the embedded python_tools package (tools.py,
// imported by every executed Workflow's main.py as `from tools import
// configure_workflow`) to disk so bare-binary (non-Docker) installs have it
// available. The Dockerfile-based deployment path bakes it in via COPY +
// ENV PYTHONPATH=/app/python_tools (the directory containing tools.py, so
// tools.py itself is the top-level importable module); this does the
// equivalent for edge-agent running directly on a device, where
// python_tools/ was never shipped alongside the binary. Returns the
// directory to put on PYTHONPATH.
func extractPythonTools(runtimeDir string) (string, error) {
	dir := filepath.Join(runtimeDir, "python_tools")
	if err := os.MkdirAll(dir, 0750); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(dir, "__init__.py"), pythonToolsInitPy, 0600); err != nil {
		return "", err
	}
	if err := os.WriteFile(filepath.Join(dir, "tools.py"), pythonToolsToolsPy, 0600); err != nil {
		return "", err
	}
	return dir, nil
}
