"use client";

// The "AI Mimic Diagram" list screen shown before entering the editor
// canvas — search, table, row actions (Open/Models/Images/Copy/Delete),
// department move menu, Copy Diagram dialog. Split out of scada.tsx
// verbatim (renamed FileListView -> DiagramListView) — no behavior change.
import React, { useCallback, useEffect, useState } from "react";
import { useTheme } from "@mui/material";
import {
  Box, Button, Typography, Paper, Stack, Divider, TextField, IconButton,
  Dialog, DialogTitle, DialogContent, DialogActions, Menu, MenuItem, Tooltip,
  CircularProgress, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TablePagination, InputAdornment, Chip, FormControl, InputLabel,
  Select, ListItemIcon, ListItemText,
} from "@mui/material";
import { Search, Add, InsertDriveFile } from "@mui/icons-material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { Storage } from "@mui/icons-material";
import ImageIcon from "@mui/icons-material/Image";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import DeleteIcon from "@mui/icons-material/DeleteOutline";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import DriveFileMoveIcon from "@mui/icons-material/DriveFileMoveOutlined";
import { getAuthHeaders } from "../../callback/index";
import { showSnackbar } from "@/components/snackbar";
import { useAlertDialog } from "@/components/AlertDialog";
import FolderOpenIcon from '@mui/icons-material/FolderOpen';
export interface ScadaFile {
  name: string;
  size: number;
  updatedAt: string;
  process?: string | null;
  createdByName?: string | null;
  updatedByName?: string | null;
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const DiagramListView: React.FC<{
  onOpen: (filename: string) => void;
  onNew: () => void;
  onDelete: (filename: string) => Promise<void>;
  onViewImages: (filename: string) => void;
  onViewModels: (filename: string) => void;
  isSuperadmin: boolean;
  availableProcesses: string[];
  onMoveDept: (filename: string, newProcess: string) => Promise<void>;
  // When provided (non-null), only files whose name appears in this list are
  // shown — used by the AI-Initiative project pages to scope this otherwise
  // shared/unfiltered list to diagrams linked to one project. null/undefined
  // (the standalone /index/scada-ai page) shows everything, unchanged.
  allowedNames?: string[] | null;
}> = ({ onOpen, onNew, onDelete, onViewImages, onViewModels, isSuperadmin, availableProcesses, onMoveDept, allowedNames }) => {
  const theme = useTheme();
  const isDark = theme.palette.mode === "dark";
  const [files, setFiles] = useState<ScadaFile[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const rowsPerPage = 10;
  const [imagesDialogFile, setImagesDialogFile] = useState<string | null>(null);
  const [moveMenuAnchor, setMoveMenuAnchor] = useState<HTMLElement | null>(null);
  const [moveMenuFile, setMoveMenuFile] = useState<string | null>(null);
  const [actionMenuAnchor, setActionMenuAnchor] = useState<HTMLElement | null>(null);
  const [actionMenuFile, setActionMenuFile] = useState<ScadaFile | null>(null);
  const { showConfirm, dialog: alertDialogEl } = useAlertDialog();

  // ── Copy diagram ──────────────────────────────────────────────────────
  // DB-only clone: loads the source diagram's nodes/edges and saves them
  // under a new project name via the normal content-save endpoint — never
  // touches the deploy flow (model upload / camera upsert / push-to-device),
  // so a copy only goes live if someone later opens it and deploys it themselves.
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [copySourceFile, setCopySourceFile] = useState<ScadaFile | null>(null);
  const [copyName, setCopyName] = useState("");
  const [copyProcess, setCopyProcess] = useState("");
  const [copySaving, setCopySaving] = useState(false);

  const openCopyDialog = (file: ScadaFile) => {
    setCopySourceFile(file);
    setCopyName(`${file.name.replace(/\.json$/i, "")}_copy`);
    setCopyProcess(file.process || "");
    setCopyDialogOpen(true);
  };

  const handleConfirmCopy = async () => {
    if (!copySourceFile || !copyName.trim()) return;
    setCopySaving(true);
    try {
      const sourceName = copySourceFile.name.replace(/\.json$/i, "");
      const loadRes = await fetch(`/api/scada-load?name=${encodeURIComponent(sourceName)}`, {
        headers: getAuthHeaders(),
      });
      if (!loadRes.ok) throw new Error("Failed to load source diagram");
      const { nodes: srcNodes, edges: srcEdges } = await loadRes.json();

      const saveRes = await fetch("/api/scada-files", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...getAuthHeaders() },
        body: JSON.stringify({
          filename: copyName.trim(),
          nodes: srcNodes,
          edges: srcEdges,
          ...(isSuperadmin ? { process: copyProcess } : {}),
        }),
      });
      if (!saveRes.ok) {
        const err = await saveRes.json().catch(() => ({}));
        throw new Error(err.error || "Copy failed");
      }

      showSnackbar(`Copied to "${copyName.trim().replace(/_/g, " ")}"`, "success");
      setCopyDialogOpen(false);
      setCopySourceFile(null);
      fetchFiles();
    } catch (e: any) {
      showSnackbar(e?.message || "Copy failed", "error");
    } finally {
      setCopySaving(false);
    }
  };

  const fetchFiles = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/scada-files", { headers: getAuthHeaders() });
      const data = await res.json();
      if (Array.isArray(data)) setFiles(data);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchFiles();
  }, [fetchFiles]);

  const filtered = files.filter((f) =>
    f.name.toLowerCase().includes(search.toLowerCase()) &&
    (!allowedNames || allowedNames.includes(f.name))
  );
  const paginated = filtered.slice(page * rowsPerPage, page * rowsPerPage + rowsPerPage);

  return (
    <Box sx={{ width: "100%", height: "87vh", display: "flex", flexDirection: "column" }}>
      {/* Header */}
      <Box sx={{
        px: 0, py: 0, pb: 4,
        borderBottom: `1px solid ${isDark ? "#2a2a2a" : "#e0e0e0"}`,
        bgcolor: isDark ? "#111" : "#fff",
        display: "flex", alignItems: "center", justifyContent: "space-between",
      }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 700, color: "text.primary" }}>
              Edge Ai Mimic Diagram
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
              {files.length} diagram{files.length !== 1 ? "s" : ""} saved
            </Typography>
          </Box>
        </Stack>
        <Button variant="contained" startIcon={<Add />} onClick={onNew} color="success" size="small" sx={{ borderRadius: 1.5, textTransform: 'none', fontWeight: 600, fontSize: '0.8rem', boxShadow: 'none', '&:hover': { boxShadow: 'none' }, flexShrink: 0 }}>
          New Diagram
        </Button>
      </Box>

      {/* Search */}
      <Box sx={{ px: 0, pt: 3, pb: 2 }}>
        <TextField
          size="small"
          placeholder="Search diagrams..."
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(0); }}
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <Search sx={{ color: "text.secondary", fontSize: 18 }} />
              </InputAdornment>
            ),
          }}
          sx={{
            width: 320,
            "& .MuiOutlinedInput-root": {
              bgcolor: isDark ? "rgba(255,255,255,0.04)" : "#fff",
              "& fieldset": { borderColor: isDark ? "#333" : "#ddd" },
              "&:hover fieldset": { borderColor: "#ff9800" },
              "&.Mui-focused fieldset": { borderColor: "#ff9800" },
            },
          }}
        />
      </Box>

      {/* Table */}
      <Box sx={{ flex: 1, px: 0, overflow: "auto" }}>
        {!loading && paginated.length === 0 ? (
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              textAlign: 'center',
            }}
          >
            <Box
              sx={{
                width: 72,
                height: 72,
                borderRadius: 4,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                border: '1px solid',
                borderColor: 'divider',
                mb: 2,
              }}
            >
              <FolderOpenIcon sx={{ fontSize: 32, color: 'text.secondary' }} />
            </Box>

            <Typography color="text.secondary" sx={{ fontSize: '0.85rem' }}>
              {search
                ? 'No diagrams match your search'
                : allowedNames
                ? 'No diagrams linked to this project yet. Create your first one!'
                : 'No diagrams yet. Create your first one!'}
            </Typography>
          </Box>
        ) : (
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 700, fontSize: "11px", color: "text.secondary", letterSpacing: "0.08em", textTransform: "uppercase", borderBottom: `1px solid ${isDark ? "#252525" : "#eee"}` }}>
                Project Name
              </TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: "11px", color: "text.secondary", letterSpacing: "0.08em", textTransform: "uppercase", borderBottom: `1px solid ${isDark ? "#252525" : "#eee"}`, width: 140 }}>
                Process
              </TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: "11px", color: "text.secondary", letterSpacing: "0.08em", textTransform: "uppercase", borderBottom: `1px solid ${isDark ? "#252525" : "#eee"}`, width: 120 }}>
                Size
              </TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: "11px", color: "text.secondary", letterSpacing: "0.08em", textTransform: "uppercase", borderBottom: `1px solid ${isDark ? "#252525" : "#eee"}`, width: 180 }}>
                Last Modified
              </TableCell>
              <TableCell sx={{ fontWeight: 700, fontSize: "11px", color: "text.secondary", letterSpacing: "0.08em", textTransform: "uppercase", borderBottom: `1px solid ${isDark ? "#252525" : "#eee"}`, width: 160 }}>
                Action
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={5} align="center" sx={{ py: 6 }}>
                  <CircularProgress size={28} />
                </TableCell>
              </TableRow>
            ) : (
              paginated.map((file, idx) => (
                <TableRow
                  key={file.name}
                  hover
                  onClick={() => onOpen(file.name)}
                  sx={{
                    cursor: "pointer",
                    bgcolor: idx % 2 === 0
                      ? "transparent"
                      : isDark ? "rgba(255,255,255,0.015)" : "rgba(0,0,0,0.012)",
                    "&:hover": {
                      bgcolor: isDark ? "rgba(255,152,0,0.07)" : "rgba(255,152,0,0.06)",
                    },
                    "& td": { borderBottom: `1px solid ${isDark ? "#1c1c1c" : "#f0f0f0"}` },
                  }}
                >
                  <TableCell>
                    <Stack direction="row" spacing={1.5} alignItems="flex-start">
                      <InsertDriveFile sx={{ fontSize: 16, color: "#ccc", mt: "2px" }} />
                      <Box>
                        <Typography sx={{ fontSize: "13px", fontWeight: 700, color: "#1976d2", lineHeight: 1.4 }}>
                          {file.name.replace(".json", "").replace(/_/g, " ")}
                        </Typography>
                        {(file.createdByName || file.updatedByName) && (
                          <Typography sx={{ fontSize: "11px", color: "text.secondary", lineHeight: 1.4 }}>
                            {file.createdByName && `Created by ${file.createdByName}`}
                            {file.updatedByName &&
                              file.updatedByName !== file.createdByName &&
                              ` · Updated by ${file.updatedByName}`}
                          </Typography>
                        )}
                      </Box>
                    </Stack>
                  </TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()}>
                    <Stack direction="row" spacing={0.5} alignItems="center">
                      {file.process ? (
                        <Chip
                          label={file.process}
                          size="small"
                          sx={{ fontSize: "11px", height: 22, fontWeight: 600 }}
                        />
                      ) : (
                        <Typography sx={{ fontSize: "12px", color: "text.disabled" }}>—</Typography>
                      )}
                      {isSuperadmin && (
                        <Tooltip title="Move to another department">
                          <IconButton
                            size="small"
                            onClick={(e) => {
                              setMoveMenuAnchor(e.currentTarget);
                              setMoveMenuFile(file.name);
                            }}
                            sx={{ p: 0.4 }}
                          >
                            <DriveFileMoveIcon sx={{ fontSize: 15 }} />
                          </IconButton>
                        </Tooltip>
                      )}
                    </Stack>
                  </TableCell>
                  <TableCell>
                    <Typography sx={{ fontSize: "12px", color: "text.secondary" }}>
                      {formatBytes(file.size)}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography sx={{ fontSize: "12px", color: "text.secondary" }}>
                      {new Date(file.updatedAt).toLocaleString("th-TH", {
                        dateStyle: "medium", timeStyle: "short"
                      })}
                    </Typography>
                  </TableCell>
                  <TableCell onClick={(e) => e.stopPropagation()} align="center">
                    <Tooltip title="Actions">
                      <IconButton
                        size="small"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActionMenuAnchor(e.currentTarget);
                          setActionMenuFile(file);
                        }}
                      >
                        <MoreVertIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        )}
      </Box>

      {/* Pagination */}
      <Box sx={{ px: 4, py: 1.5, borderTop: `1px solid ${isDark ? "#1a1a1a" : "#eee"}` }}>
        <TablePagination
          component="div"
          count={filtered.length}
          page={page}
          onPageChange={(_, p) => setPage(p)}
          rowsPerPage={rowsPerPage}
          rowsPerPageOptions={[rowsPerPage]}
          sx={{
            "& .MuiTablePagination-toolbar": { minHeight: 40 },
            "& .MuiTablePagination-displayedRows": { fontSize: "12px", color: "text.secondary" },
          }}
        />
      </Box>

      {/* Move-department menu — superadmin only, opened by clicking a row's Process chip */}
      <Menu
        anchorEl={moveMenuAnchor}
        open={Boolean(moveMenuAnchor)}
        onClose={() => { setMoveMenuAnchor(null); setMoveMenuFile(null); }}
      >
        {availableProcesses.map((p) => (
          <MenuItem
            key={p}
            onClick={async () => {
              const filename = moveMenuFile;
              setMoveMenuAnchor(null);
              setMoveMenuFile(null);
              if (filename) {
                await onMoveDept(filename, p);
                fetchFiles();
              }
            }}
          >
            {p}
          </MenuItem>
        ))}
      </Menu>

      {/* Row actions menu — collapses Open/Models/Images/Copy/Delete into one menu */}
      <Menu
        anchorEl={actionMenuAnchor}
        open={Boolean(actionMenuAnchor)}
        onClose={() => { setActionMenuAnchor(null); setActionMenuFile(null); }}
        MenuListProps={{ dense: true, sx: { py: 0.5 } }}
        PaperProps={{
          sx: {
            minWidth: 172,
            borderRadius: "10px",
            "& .MuiMenuItem-root": { fontSize: "12.5px", minHeight: 32, borderRadius: "6px", mx: 0.5, my: 0.15 },
            "& .MuiListItemIcon-root": { minWidth: 28 },
          },
        }}
      >
        <MenuItem
          onClick={() => {
            const f = actionMenuFile;
            setActionMenuAnchor(null);
            setActionMenuFile(null);
            if (f) onOpen(f.name);
          }}
        >
          <ListItemIcon><OpenInNewIcon sx={{ fontSize: 12 }} /></ListItemIcon>
          <ListItemText>Open File</ListItemText>
        </MenuItem>
        <MenuItem
          onClick={() => {
            const f = actionMenuFile;
            setActionMenuAnchor(null);
            setActionMenuFile(null);
            if (f) onViewModels(f.name);
          }}
        >
          <ListItemIcon><Storage sx={{ fontSize: 12 }}  /></ListItemIcon>
          <ListItemText>View Models</ListItemText>
        </MenuItem>
        <MenuItem
          onClick={() => {
            const f = actionMenuFile;
            setActionMenuAnchor(null);
            setActionMenuFile(null);
            if (f) onViewImages(f.name);
          }}
        >
          <ListItemIcon><ImageIcon sx={{ fontSize: 12 }}  /></ListItemIcon>
          <ListItemText>View Images</ListItemText>
        </MenuItem>
        <MenuItem
          onClick={() => {
            const f = actionMenuFile;
            setActionMenuAnchor(null);
            setActionMenuFile(null);
            if (f) openCopyDialog(f);
          }}
        >
          <ListItemIcon><ContentCopyIcon sx={{ fontSize: 12 }} /></ListItemIcon>
          <ListItemText>Copy Diagram</ListItemText>
        </MenuItem>
        <Divider sx={{ my: "4px !important" }} />
        <MenuItem
          onClick={async () => {
            const f = actionMenuFile;
            setActionMenuAnchor(null);
            setActionMenuFile(null);
            if (!f) return;
            if (!(await showConfirm(`ลบ "${f.name.replace(".json", "").replace(/_/g, " ")}" ?`))) return;
            await onDelete(f.name);
            fetchFiles();
          }}
        >
          <ListItemIcon><DeleteIcon sx={{ fontSize: 16 }} color="error" /></ListItemIcon>
          <ListItemText sx={{ color: "error.main" }}>Delete</ListItemText>
        </MenuItem>
      </Menu>

      {/* Copy Diagram dialog — DB-only clone, never touches the deploy flow */}
      <Dialog open={copyDialogOpen} onClose={() => setCopyDialogOpen(false)} maxWidth="xs" fullWidth
        PaperProps={{ sx: { bgcolor: "background.paper", backgroundImage: "none", border: "1px solid", borderColor: "divider", borderRadius: 2, boxShadow: (theme) => theme.palette.mode === "dark" ? 24 : 3 } }}>
        <DialogTitle>Copy Diagram</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" mb={2}>
            Copies &quot;{copySourceFile?.name.replace(".json", "").replace(/_/g, " ")}&quot; into a new project.
            This only saves to the database — nothing gets pushed to any device unless you open the copy
            and deploy it yourself.
          </Typography>
          <TextField
            autoFocus
            fullWidth
            size="small"
            label="New Project Name"
            value={copyName}
            onChange={(e) => setCopyName(e.target.value)}
            disabled={copySaving}
          />
          {isSuperadmin && (
            <FormControl fullWidth size="small" sx={{ mt: 2 }}>
              <InputLabel id="copy-diagram-process-label">Department</InputLabel>
              <Select
                labelId="copy-diagram-process-label"
                label="Department"
                value={copyProcess}
                onChange={(e) => setCopyProcess(e.target.value)}
                disabled={copySaving}
              >
                {availableProcesses.map((p) => (
                  <MenuItem key={p} value={p}>{p}</MenuItem>
                ))}
              </Select>
            </FormControl>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCopyDialogOpen(false)} disabled={copySaving} sx={{ color: "#bbb" }}>
            Cancel
          </Button>
          <Button
            onClick={handleConfirmCopy}
            variant="contained"
            disabled={copySaving || !copyName.trim()}
            sx={{ bgcolor: "#ff9800", "&:hover": { bgcolor: "#f57c00" } }}
          >
            {copySaving ? "Copying…" : "Copy"}
          </Button>
        </DialogActions>
      </Dialog>

      {alertDialogEl}
    </Box>
  );
};
