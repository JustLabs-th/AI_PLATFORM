"use client";
import React, { useState, useCallback, useRef } from "react";
import { Dialog, DialogContent, DialogContentText, DialogActions, Button } from "@mui/material";

interface DialogState {
  open: boolean;
  message: string;
  mode: "alert" | "confirm";
}

/**
 * Drop-in replacement for window.alert()/window.confirm() using an MUI Dialog
 * instead of the native browser prompt. Usage:
 *
 *   const { showAlert, showConfirm, dialog } = useAlertDialog();
 *   await showAlert("Something happened");
 *   if (!(await showConfirm("Delete this?"))) return;
 *   return <>...{dialog}</>;
 *
 * Render `{dialog}` once, anywhere in the same component's JSX tree.
 */
export function useAlertDialog() {
  const [state, setState] = useState<DialogState>({ open: false, message: "", mode: "alert" });
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const showAlert = useCallback((message: string) => {
    return new Promise<void>((resolve) => {
      resolverRef.current = () => resolve();
      setState({ open: true, message, mode: "alert" });
    });
  }, []);

  const showConfirm = useCallback((message: string) => {
    return new Promise<boolean>((resolve) => {
      resolverRef.current = (v: boolean) => resolve(v);
      setState({ open: true, message, mode: "confirm" });
    });
  }, []);

  const handleClose = useCallback((result: boolean) => {
    setState((s) => ({ ...s, open: false }));
    resolverRef.current?.(result);
    resolverRef.current = null;
  }, []);

  const dialog = (
    <Dialog
      open={state.open}
      onClose={() => handleClose(false)}
      maxWidth="xs"
      fullWidth
      PaperProps={{ sx: { bgcolor: "background.paper", backgroundImage: "none", border: "1px solid", borderColor: "divider", borderRadius: 2, boxShadow: (theme) => theme.palette.mode === "dark" ? 24 : 3 } }}
    >
      <DialogContent sx={{ pt: 3 }}>
        <DialogContentText sx={{ whiteSpace: "pre-line", color: "text.primary" }}>{state.message}</DialogContentText>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {state.mode === "confirm" && (
          <Button onClick={() => handleClose(false)} sx={{ color: "text.secondary" }}>
            Cancel
          </Button>
        )}
        <Button
          onClick={() => handleClose(true)}
          variant="contained"
          color={state.mode === "confirm" ? "error" : "primary"}
          autoFocus
        >
          OK
        </Button>
      </DialogActions>
    </Dialog>
  );

  return { showAlert, showConfirm, dialog };
}
