"use client";
// ==================== SNACKBAR ====================
import { Snackbar, Alert } from "@mui/material";
import { useState, useCallback } from "react";

let _showSnackbar: (message: string, severity?: "success" | "error" | "warning" | "info") => void = () => {};

export const showSnackbar = (
  message: string,
  severity: "success" | "error" | "warning" | "info" = "info"
) => {
  _showSnackbar(message, severity);
};

export const SnackbarProvider: React.FC = () => {
  const [snackbar, setSnackbar] = useState<{
    open: boolean;
    message: string;
    severity: "success" | "error" | "warning" | "info";
  }>({ open: false, message: "", severity: "info" });

  _showSnackbar = useCallback((message, severity = "info") => {
    setSnackbar({ open: true, message, severity });
  }, []);

  return (
    <Snackbar
      open={snackbar.open}
      autoHideDuration={4000}
      onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))}
      anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
    >
      <Alert
        onClose={() => setSnackbar((prev) => ({ ...prev, open: false }))}
        severity={snackbar.severity}
        variant="filled"
        sx={{ minWidth: 250 }}
      >
        {snackbar.message}
      </Alert>
    </Snackbar>
  );
};