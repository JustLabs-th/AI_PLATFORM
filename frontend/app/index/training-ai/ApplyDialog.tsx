"use client";

// "Apply Configuration" dialog — choose Save to Database / Deploy to
// Machines, pick target serviceAi devices, confirm. Split out of scada.tsx
// verbatim — purely presentational; the actual save/model-upload/deploy
// orchestration (handleApply) stays in the parent since it touches many
// pieces of top-level state.
import React from "react";
import type { Node } from "@xyflow/react";
import {
  Box, Button, Typography, Paper, Stack, Dialog, DialogTitle, DialogContent,
  DialogActions, Chip, Checkbox, FormControlLabel,
} from "@mui/material";
import { Memory, SettingsSystemDaydream } from "@mui/icons-material";

interface ApplyDialogProps {
  open: boolean;
  onClose: () => void;
  nodes: Node[];
  applyDeploy: boolean;
  setApplyDeploy: React.Dispatch<React.SetStateAction<boolean>>;
  selectedServiceAiIds: Set<string>;
  setSelectedServiceAiIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  onApply: () => void;
}

export function ApplyDialog({
  open, onClose, nodes, applyDeploy, setApplyDeploy,
  selectedServiceAiIds, setSelectedServiceAiIds, onApply,
}: ApplyDialogProps) {
  const aiNodes = nodes.filter((n) => n.type === "serviceAi" && n.data?.ipAddress);
  const allSelected = aiNodes.length > 0 && aiNodes.every((n) => selectedServiceAiIds.has(n.id));
  const toggleAll = () => allSelected
    ? setSelectedServiceAiIds(new Set())
    : setSelectedServiceAiIds(new Set(aiNodes.map((n) => n.id)));

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth
      PaperProps={{ sx: { bgcolor: "background.paper", backgroundImage: "none", border: "1px solid #2a2a2a" } }}>
      <DialogTitle sx={{ borderBottom: "1px solid #222", pb: 1.5, display: "flex", alignItems: "center", gap: 1.5 }}>
        <Box>
          <Typography sx={{ color: "#fff", fontWeight: 700, fontSize: "1rem", lineHeight: 1.2 }}>Apply Configuration</Typography>
          <Typography sx={{ color: "#666", fontSize: "0.72rem" }}>Select the desired action</Typography>
        </Box>
      </DialogTitle>

      <DialogContent sx={{ pt: 2.5, px: 2.5 }}>
        {/* ── Action Cards ── */}
        <Stack direction="row" spacing={2} sx={{ mb: 2.5,mt:2 }}>
          <Paper elevation={0} sx={{
            flex: 1, p: 2, borderRadius: 2, border: "1px solid #4caf50",
            bgcolor: "rgba(76,175,80,0.07)", display: "flex", flexDirection: "column", gap: 0.5,
          }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Checkbox checked disabled size="small" color="success" />
              <Typography sx={{ fontWeight: 700, color: "#fff", fontSize: "0.88rem" }}>Save to Database</Typography>
            </Box>
            <Typography sx={{ color: "#666", fontSize: "0.72rem", ml: "34px" }}>
              Diagram layout · Camera config · Nodes &amp; Edges
            </Typography>
          </Paper>

          <Paper elevation={0} onClick={() => setApplyDeploy((v) => !v)} sx={{
            flex: 1, p: 2, borderRadius: 2, cursor: "pointer", transition: "border-color 0.2s, background 0.2s",
            border: `1px solid ${applyDeploy ? "#1976d2" : "#333"}`,
            bgcolor: applyDeploy ? "rgba(25,118,210,0.07)" : "rgba(255,255,255,0.02)",
            display: "flex", flexDirection: "column", gap: 0.5,
            "&:hover": { borderColor: applyDeploy ? "#1976d2" : "#555" },
          }}>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
              <Checkbox checked={applyDeploy} size="small" sx={{ pointerEvents: "none" }} />
              <Typography sx={{ fontWeight: 700, color: "#fff", fontSize: "0.88rem" }}>Deploy to Machines</Typography>
            </Box>
            <Typography sx={{ color: "#666", fontSize: "0.72rem", ml: "34px" }}>
              Push code · Restart services · Run mode
            </Typography>
          </Paper>
        </Stack>

        {/* ── Machine List ── */}
        {applyDeploy && (
          <Box>
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 1 }}>
              <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                <Typography sx={{ color: "#aaa", fontSize: "0.8rem", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.06em" }}>
                  Target Machines
                </Typography>
                <Chip label={`${selectedServiceAiIds.size} / ${aiNodes.length}`} size="small"
                  sx={{ height: 18, fontSize: "0.68rem", bgcolor: "#1e3a5f", color: "#64b5f6" }} />
              </Box>
              <FormControlLabel
                control={<Checkbox size="small" checked={allSelected} indeterminate={!allSelected && selectedServiceAiIds.size > 0} onChange={toggleAll} />}
                label={<Typography sx={{ color: "#888", fontSize: "0.78rem" }}>All</Typography>}
                sx={{ m: 0 }}
              />
            </Box>

            <Stack spacing={1} sx={{ maxHeight: 260, overflow: "auto", pr: 0.5 }}>
              {aiNodes.length === 0 ? (
                <Typography sx={{ color: "#444", fontSize: "0.85rem", textAlign: "center", py: 3 }}>
                  No serviceAi machines configured
                </Typography>
              ) : aiNodes.map((n) => {
                const isChecked = selectedServiceAiIds.has(n.id);
                return (
                  <Paper key={n.id} elevation={0} onClick={() =>
                    setSelectedServiceAiIds((prev) => { const next = new Set(prev); if (isChecked) next.delete(n.id); else next.add(n.id); return next; })
                  } sx={{
                    display: "flex", alignItems: "center", px: 1.5, py: 1.25, borderRadius: 1.5, cursor: "pointer",

                    bgcolor: isChecked ? "rgba(25,118,210,0.06)" : "rgba(255,255,255,0.02)",
                    transition: "border-color 0.15s, background 0.15s",
                    "&:hover": { borderColor: isChecked ? "#1976d2" : "#444", bgcolor: isChecked ? "rgba(25,118,210,0.08)" : "rgba(255,255,255,0.04)" },
                  }}>
                    <Checkbox size="small" checked={isChecked} sx={{ pointerEvents: "none", mr: 1, p: 0 }} />
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                        <Typography sx={{ color: "#fff", fontWeight: 700, fontSize: "0.88rem", fontFamily: "monospace" }}>
                          {n.data?.ipAddress as string}
                        </Typography>
                        {typeof n.data?.sourceFolder === "string" && (
                          <Chip
                            label={n.data.sourceFolder}
                            size="small"
                            sx={{
                              height: 18,
                              fontSize: "0.65rem",
                              bgcolor: "#1a2e4a",
                              color: "#90caf9",
                              fontWeight: 600,
                              letterSpacing: "0.02em"
                            }}
                          />
                        )}
                      </Box>
                      <Box sx={{ display: "flex", alignItems: "center", gap: 1.5, mt: 0.4 }}>
                        {n.data?.modelName && (
                          <Typography sx={{ color: "#888", fontSize: "0.75rem", display: "flex", alignItems: "center", gap: 0.5 }}>
                            <Memory sx={{ fontSize: 12, color: "#555" }} />
                            {n.data.modelName as string}
                          </Typography>
                        )}
                        {(n.data as any)?.label && (
                          <Typography sx={{ color: "#555", fontSize: "0.72rem" }}>
                            · {(n.data as any).label}
                          </Typography>
                        )}
                      </Box>
                    </Box>
                    <Box sx={{ width: 8, height: 8, borderRadius: "50%", bgcolor: isChecked ? "#1976d2" : "#333", flexShrink: 0 }} />
                  </Paper>
                );
              })}
            </Stack>
          </Box>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 2.5, pb: 2, pt: 1.5, borderTop: "1px solid #222" }}>
        <Button onClick={onClose} sx={{ color: "#bbb" }} size="small">Cancel</Button>
        <Box sx={{ flex: 1 }} />
        <Button
          size="small"
          onClick={onApply}
          variant="contained" startIcon={<SettingsSystemDaydream />}
          sx={{ bgcolor: "#ff9800", "&:hover": { bgcolor: "#f57c00" }, px: 3, fontWeight: 700 }}>
          Apply
        </Button>
      </DialogActions>
    </Dialog>
  );
}
