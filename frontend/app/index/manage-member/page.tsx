"use client";
import React, { useEffect, useState } from "react";
import ProtectedRoute from "../../../components/ProtectedRoute";
import {
  useMediaQuery,
  useTheme,
  Typography,
  Box,
  Button,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Paper,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  MenuItem,
  Chip,
  Avatar,
  Stack,
  Card,
  CardContent,
  Grid,
  InputAdornment,
  Tooltip,
  Alert,
  Divider,
  alpha,
} from "@mui/material";
import {
  Add,
  Edit,
  Delete,
  Search,
  Visibility,
  VisibilityOff,
  AdminPanelSettings,
  Person,
  Shield,
  Warning,
  LockReset,
  GroupOutlined,
  ShieldOutlined,
  PersonOutline,
} from "@mui/icons-material";
import Loader from "@/components/loader";
import { useAlertDialog } from "@/components/AlertDialog";
import { aiFetch, getStoredUser, type AiUser } from "@/lib/aiAuth";

// New AI Service API is a flat 2-tier model (is_system_admin true/false) —
// the old 3-tier role (1=Superadmin/2=Admin/3=User) collapses here, same
// decision applied everywhere else this session: Admin (2) merges into
// plain User (3). Only admins can manage members at all now (the old
// role-2-with-partial-permissions tier no longer exists).
const ACCENT = "#0073EA";


const ManageMember: React.FC = () => {
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("md"));
  const isSmallMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const ROLE_COLORS = {
    admin: theme.palette.error.main,
    user: theme.palette.primary.main,
  };
  const [users, setUsers] = useState<AiUser[]>([]);
  const [filteredUsers, setFilteredUsers] = useState<AiUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const { showAlert, dialog: alertDialogEl } = useAlertDialog();

  const [currentUser, setCurrentUser] = useState<AiUser | null>(null);
  const isCurrentUserAdmin = currentUser?.is_system_admin === true;

  useEffect(() => {
    setCurrentUser(getStoredUser());
  }, []);

  // ── Add/Edit dialog ────────────────────────────────────────────────────
  const [openDialog, setOpenDialog] = useState(false);
  const [editingUser, setEditingUser] = useState<AiUser | null>(null); // null id => creating
  const [formEmployeeId, setFormEmployeeId] = useState("");
  const [formName, setFormName] = useState("");
  const [formPassword, setFormPassword] = useState(""); // only used when creating
  const [formIsAdmin, setFormIsAdmin] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);

  // ── Deactivate dialog ──────────────────────────────────────────────────
  const [openDeactivateDialog, setOpenDeactivateDialog] = useState(false);
  const [deactivatingUser, setDeactivatingUser] = useState<AiUser | null>(null);
  const [deactivateConfirmName, setDeactivateConfirmName] = useState("");

  // ── Reset password dialog ──────────────────────────────────────────────
  const [openResetDialog, setOpenResetDialog] = useState(false);
  const [resettingUser, setResettingUser] = useState<AiUser | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [showResetPassword, setShowResetPassword] = useState(false);

  const fetchData = async () => {
    try {
      setLoading(true);
      const res = await aiFetch("/users?limit=200&offset=0");
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || "Failed to load users");
      // Hide deactivated accounts from the main list — matches the old
      // IS_DELETE===0 filtering behavior.
      const active: AiUser[] = (body.data || []).filter((u: AiUser) => u.is_active);
      setUsers(active);
      setFilteredUsers(active);
    } catch (error) {
      console.error("Fetch Error:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  useEffect(() => {
    const q = searchQuery.toLowerCase();
    setFilteredUsers(
      users.filter(
        (u) => u.name.toLowerCase().includes(q) || u.employee_id.toLowerCase().includes(q)
      )
    );
  }, [searchQuery, users]);

  const getRoleInfo = (isAdmin: boolean) =>
    isAdmin
      ? { label: "Superadmin", color: ROLE_COLORS.admin, icon: <Shield fontSize="small" /> }
      : { label: "User", color: ROLE_COLORS.user, icon: <Person fontSize="small" /> };

  const handleOpenDialog = (user?: AiUser) => {
    setEditingUser(user || null);
    setFormEmployeeId(user?.employee_id || "");
    setFormName(user?.name || "");
    setFormPassword("");
    setFormIsAdmin(user?.is_system_admin ?? false);
    setOpenDialog(true);
  };

  const handleCloseDialog = () => {
    setOpenDialog(false);
    setEditingUser(null);
    setShowPassword(false);
  };

  const handleOpenDeactivateDialog = (user: AiUser) => {
    setDeactivatingUser(user);
    setDeactivateConfirmName("");
    setOpenDeactivateDialog(true);
  };

  const handleCloseDeactivateDialog = () => {
    setOpenDeactivateDialog(false);
    setDeactivatingUser(null);
    setDeactivateConfirmName("");
  };

  const handleOpenResetDialog = (user: AiUser) => {
    setResettingUser(user);
    setResetPassword("");
    setOpenResetDialog(true);
  };

  const handleCloseResetDialog = () => {
    setOpenResetDialog(false);
    setResettingUser(null);
    setShowResetPassword(false);
  };

  const handleSave = async () => {
    if (!formEmployeeId.trim() || !formName.trim()) return;
    if (!editingUser && formPassword.trim().length < 12) {
      await showAlert("Password must be at least 12 characters.");
      return;
    }
    setSaving(true);
    try {
      const res = editingUser
        ? await aiFetch(`/users/${editingUser.id}`, {
            method: "PUT",
            // employee_id/password can't be changed via update — see
            // UpdateUserInputBody in the API spec (name/role only).
            body: { name: formName.trim(), is_system_admin: formIsAdmin },
          })
        : await aiFetch("/users", {
            method: "POST",
            body: {
              employee_id: formEmployeeId.trim(),
              name: formName.trim(),
              password: formPassword,
              is_system_admin: formIsAdmin,
            },
          });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || body?.title || "Save failed");
      }
      await fetchData();
      handleCloseDialog();
    } catch (error: any) {
      console.error("Save Error:", error);
      await showAlert(error?.message || "Failed to save user.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeactivate = async () => {
    if (!deactivatingUser) return;
    if (deactivateConfirmName.trim() !== deactivatingUser.name.trim()) {
      await showAlert("Name does not match. Please type the exact name to confirm.");
      return;
    }
    try {
      const res = await aiFetch(`/users/${deactivatingUser.id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || body?.title || "Deactivate failed");
      }
      await fetchData();
      handleCloseDeactivateDialog();
    } catch (error: any) {
      console.error("Deactivate Error:", error);
      await showAlert(error?.message || "Failed to deactivate user.");
    }
  };

  const handleResetPassword = async () => {
    if (!resettingUser) return;
    if (resetPassword.trim().length < 12) {
      await showAlert("Password must be at least 12 characters.");
      return;
    }
    try {
      const res = await aiFetch(`/users/${resettingUser.id}/reset-password`, {
        method: "POST",
        body: { password: resetPassword },
      });
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.detail || body?.title || "Reset password failed");
      }
      handleCloseResetDialog();
      await showAlert("Password reset successfully.");
    } catch (error: any) {
      console.error("Reset Password Error:", error);
      await showAlert(error?.message || "Failed to reset password.");
    }
  };

  const getInitials = (name: string) =>
    name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2);

  const adminCount = users.filter((u) => u.is_system_admin).length;
  const userCount = users.length - adminCount;

  return (
    <ProtectedRoute requireSystemAdmin>
      {loading && <Loader />}
      {/* Header */}
      <Box
        display="flex"
        justifyContent="space-between"
        alignItems="flex-end"
        mb={3}
        flexWrap="wrap"
        gap={2}
      >
        <Box sx={{ minWidth: 0 }}>
          <Typography
            variant={isSmallMobile ? "h6" : "h5"}
            fontWeight={800}
            sx={{ fontSize: { xs: "1.1rem", sm: "1.5rem" }, lineHeight: 1.2, letterSpacing: "0.01em" }}
          >
            Manage Member
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            View, add, and manage access for members in this workspace.
          </Typography>
        </Box>
        {isCurrentUserAdmin && (
          <Button
            variant="contained"
            disableElevation
            startIcon={<Add sx={{ fontSize: 18 }} />}
            onClick={() => handleOpenDialog()}
            size="small"
            sx={{
              borderRadius: "8px",
              textTransform: "none",
              fontWeight: 700,
              px: 2.25,
              py: 0.9,
              bgcolor: ACCENT,
              "&:hover": { bgcolor: "#005bb8" },
            }}
          >
            Add Member
          </Button>
        )}
      </Box>
      {/* Stat cards */}
      <Grid container spacing={2} mb={3}>
        <Grid
          size={{
            xs: 12,
            sm: 4
          }}>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              p: 2,
              borderRadius: "10px",
              border: "1px solid",
              borderColor: "divider",
              borderLeft: `3px solid ${ACCENT}`,
            }}
          >
            <Box
              sx={{
                width: 38,
                height: 38,
                borderRadius: "8px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                bgcolor: alpha(ACCENT, 0.1),
                color: ACCENT,
                flexShrink: 0,
              }}
            >
              <GroupOutlined fontSize="small" />
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, letterSpacing: "0.04em" }}>
                TOTAL MEMBERS
              </Typography>
              <Typography variant="h6" fontWeight={800} sx={{ fontSize: "1.25rem", lineHeight: 1.2 }}>
                {users.length}
              </Typography>
            </Box>
          </Box>
        </Grid>
        <Grid
          size={{
            xs: 12,
            sm: 4
          }}>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              p: 2,
              borderRadius: "10px",
              border: "1px solid",
              borderColor: "divider",
              borderLeft: `3px solid ${ROLE_COLORS.admin}`,
            }}
          >
            <Box
              sx={{
                width: 38,
                height: 38,
                borderRadius: "8px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                bgcolor: alpha(ROLE_COLORS.admin, 0.1),
                color: ROLE_COLORS.admin,
                flexShrink: 0,
              }}
            >
              <ShieldOutlined fontSize="small" />
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, letterSpacing: "0.04em" }}>
                SUPERADMINS
              </Typography>
              <Typography variant="h6" fontWeight={800} sx={{ fontSize: "1.25rem", lineHeight: 1.2 }}>
                {adminCount}
              </Typography>
            </Box>
          </Box>
        </Grid>
        <Grid
          size={{
            xs: 12,
            sm: 4
          }}>
          <Box
            sx={{
              display: "flex",
              alignItems: "center",
              gap: 1.5,
              p: 2,
              borderRadius: "10px",
              border: "1px solid",
              borderColor: "divider",
              borderLeft: `3px solid ${theme.palette.mode === "dark" ? "#64748b" : "#94a3b8"}`,
            }}
          >
            <Box
              sx={{
                width: 38,
                height: 38,
                borderRadius: "8px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                bgcolor: theme.palette.mode === "dark" ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.04)",
                color: theme.palette.text.secondary,
                flexShrink: 0,
              }}
            >
              <PersonOutline fontSize="small" />
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, letterSpacing: "0.04em" }}>
                USERS
              </Typography>
              <Typography variant="h6" fontWeight={800} sx={{ fontSize: "1.25rem", lineHeight: 1.2 }}>
                {userCount}
              </Typography>
            </Box>
          </Box>
        </Grid>
      </Grid>
      {/* Search */}
      <TextField
        fullWidth
        size="small"
        placeholder="Search by name or employee ID..."
        value={searchQuery}
        onChange={(e) => setSearchQuery(e.target.value)}
        InputProps={{
          startAdornment: (
            <InputAdornment position="start">
              <Search sx={{ fontSize: 18, color: "text.secondary" }} />
            </InputAdornment>
          ),
        }}
        sx={{
          mb: 3,
          "& .MuiOutlinedInput-root": {
            borderRadius: "8px",
            bgcolor: (t) => (t.palette.mode === "dark" ? "rgba(255,255,255,0.03)" : "#fff"),
          },
        }}
      />
      {/* Table for Desktop */}
      {!isMobile ? (
        <TableContainer
          component={Paper}
          elevation={0}
          //sx={{ borderRadius: "10px", border: "1px solid", borderColor: "divider" }}
        >
          <Table>
            <TableHead>
              <TableRow
                sx={{
                  "& .MuiTableCell-root": {
                    fontSize: "0.72rem",
                    fontWeight: 700,
                    letterSpacing: "0.06em",
                    textTransform: "uppercase",
                    color: "text.secondary",
                    //bgcolor: (t) => (t.palette.mode === "dark" ? "rgba(255,255,255,0.03)" : "#f8fafc"),
                    padding: "12px 16px",
                    //borderBottom: "1px solid",
                    borderColor: "divider",
                  },
                }}
              >
                <TableCell>Employee</TableCell>
                <TableCell>Employee ID</TableCell>
                <TableCell>Role</TableCell>
                <TableCell align="center">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredUsers.map((user) => {
                const roleInfo = getRoleInfo(user.is_system_admin);
                return (
                  <TableRow
                    key={user.id}
                    hover
                    sx={{
                      "&:last-of-type .MuiTableCell-root": { borderBottom: 0 },
                      "& .MuiTableCell-root": { padding: "10px 16px" },
                    }}
                  >
                    <TableCell>
                      <Box display="flex" alignItems="center" gap={1.5}>
                        <Avatar
                          sx={{
                            bgcolor: roleInfo.color,
                            color: "#fff",
                            width: 34,
                            height: 34,
                            fontSize: "0.9rem",
                            fontWeight: 700,
                          }}
                        >
                          {getInitials(user.name)}
                        </Avatar>
                        <Typography variant="body2" fontWeight={600}>
                          {user.name}
                        </Typography>
                      </Box>
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" fontFamily="monospace" color="text.secondary">
                        {user.employee_id}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Chip
                        icon={roleInfo.icon}
                        label={roleInfo.label}
                        size="small"
                        sx={{
                          bgcolor: alpha(roleInfo.color, 0.1),
                          color: roleInfo.color,
                          fontWeight: 700,
                          fontSize: "0.72rem",
                          border: `1px solid ${alpha(roleInfo.color, 0.25)}`,
                          "& .MuiChip-icon": { color: roleInfo.color },
                        }}
                      />
                    </TableCell>
                    <TableCell align="center">
                      <Stack direction="row" spacing={0.5} justifyContent="center">
                        <Tooltip title={isCurrentUserAdmin ? "Edit" : "No permission"}>
                          <span>
                            <IconButton size="small" onClick={() => handleOpenDialog(user)} disabled={!isCurrentUserAdmin}>
                              <Edit fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                        <Tooltip title={isCurrentUserAdmin ? "Reset password" : "No permission"}>
                          <span>
                            <IconButton size="small" onClick={() => handleOpenResetDialog(user)} disabled={!isCurrentUserAdmin}>
                              <LockReset fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                        <Tooltip title={isCurrentUserAdmin ? "Deactivate" : "No permission"}>
                          <span>
                            <IconButton size="small" color="error" onClick={() => handleOpenDeactivateDialog(user)} disabled={!isCurrentUserAdmin}>
                              <Delete fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })}
              {filteredUsers.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} align="center" sx={{ py: 5, border: 0 }}>
                    <Typography variant="body2" color="text.secondary">
                      No members match your search.
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      ) : (
        /* Cards for Mobile */
        (<Stack spacing={1.5}>
          {filteredUsers.map((user) => {
            const roleInfo = getRoleInfo(user.is_system_admin);
            return (
              <Card key={user.id} elevation={0} sx={{ borderRadius: "10px", border: "1px solid", borderColor: "divider", backgroundImage: "none" }}>
                <CardContent sx={{ "&:last-child": { pb: 2 } }}>
                  <Box display="flex" justifyContent="space-between" alignItems="flex-start" mb={1.5}>
                    <Box display="flex" alignItems="center" gap={1.5} flex={1} minWidth={0}>
                      <Avatar
                        sx={{
                          bgcolor: alpha(roleInfo.color, 0.12),
                          color: roleInfo.color,
                          border: `1px solid ${alpha(roleInfo.color, 0.3)}`,
                          width: 38,
                          height: 38,
                          fontWeight: 700,
                          fontSize: "0.85rem",
                        }}
                      >
                        {getInitials(user.name)}
                      </Avatar>
                      <Box minWidth={0}>
                        <Typography variant="body1" fontWeight={700} sx={{ fontSize: "0.92rem" }} noWrap>
                          {user.name}
                        </Typography>
                        <Chip
                          icon={roleInfo.icon}
                          label={roleInfo.label}
                          size="small"
                          sx={{
                            mt: 0.5,
                            bgcolor: alpha(roleInfo.color, 0.1),
                            color: roleInfo.color,
                            fontWeight: 700,
                            fontSize: "0.68rem",
                            height: 22,
                            border: `1px solid ${alpha(roleInfo.color, 0.25)}`,
                            "& .MuiChip-icon": { color: roleInfo.color },
                          }}
                        />
                      </Box>
                    </Box>
                    <Stack direction="row" spacing={0.25}>
                      <IconButton size="small" onClick={() => handleOpenDialog(user)} disabled={!isCurrentUserAdmin}>
                        <Edit fontSize="small" />
                      </IconButton>
                      <IconButton size="small" onClick={() => handleOpenResetDialog(user)} disabled={!isCurrentUserAdmin}>
                        <LockReset fontSize="small" />
                      </IconButton>
                      <IconButton size="small" color="error" onClick={() => handleOpenDeactivateDialog(user)} disabled={!isCurrentUserAdmin}>
                        <Delete fontSize="small" />
                      </IconButton>
                    </Stack>
                  </Box>

                  <Divider sx={{ mb: 1.5 }} />

                  <Grid container spacing={1.5}>
                    <Grid size={12}>
                      <Typography variant="caption" color="text.secondary">
                        Employee ID
                      </Typography>
                      <Typography variant="body2" fontFamily="monospace" fontWeight={600}>
                        {user.employee_id}
                      </Typography>
                    </Grid>
                  </Grid>
                </CardContent>
              </Card>
            );
          })}
          {filteredUsers.length === 0 && (
            <Box sx={{ py: 5, textAlign: "center" }}>
              <Typography variant="body2" color="text.secondary">
                No members match your search.
              </Typography>
            </Box>
          )}
        </Stack>)
      )}
      {/* Add/Edit Dialog */}
      <Dialog
        open={openDialog}
        onClose={handleCloseDialog}
        maxWidth="sm"
        fullWidth
        PaperProps={{ sx: { borderRadius: "12px", border: "1px solid", borderColor: "divider", backgroundImage: "none" } }}
      >
        <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3 }}>
          <Typography variant="h6" fontWeight={800} sx={{ fontSize: "1.15rem" }}>
            {editingUser ? "Edit Member" : "Add New Member"}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            {editingUser ? "Update this member's name and role below." : "Fill in the details to create a new account."}
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ px: 3, "& .MuiOutlinedInput-root": { borderRadius: "8px" } }}>
          <Grid container spacing={2.5} sx={{ mt: 0.5 }}>
            <Grid
              size={{
                xs: 12,
                sm: 6
              }}>
              <TextField
                label="Employee ID"
                size="small"
                fullWidth
                required
                disabled={!!editingUser} // immutable after creation — not supported by the update API
                helperText={editingUser ? "Employee ID can't be changed" : ""}
                value={formEmployeeId}
                onChange={(e) => setFormEmployeeId(e.target.value)}
              />
            </Grid>
            <Grid
              size={{
                xs: 12,
                sm: 6
              }}>
              <TextField
                label="Full Name"
                size="small"
                fullWidth
                required
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
              />
            </Grid>

            {!editingUser && (
              <Grid
                size={{
                  xs: 12,
                  sm: 6
                }}>
                <TextField
                  label="Password"
                  size="small"
                  fullWidth
                  required
                  type={showPassword ? "text" : "password"}
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  helperText="At least 12 characters"
                  InputProps={{
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton size="small" onClick={() => setShowPassword(!showPassword)} edge="end">
                          {showPassword ? <VisibilityOff /> : <Visibility />}
                        </IconButton>
                      </InputAdornment>
                    ),
                  }}
                />
              </Grid>
            )}
            <Grid
              size={{
                xs: 12,
                sm: editingUser ? 12 : 6
              }}>
              <TextField
                select
                label="Role"
                size="small"
                fullWidth
                required
                value={formIsAdmin ? "admin" : "user"}
                onChange={(e) => setFormIsAdmin(e.target.value === "admin")}
              >
                <MenuItem value="user">
                  <Box display="flex" alignItems="center" gap={1}>
                    <Person fontSize="small" /> User
                  </Box>
                </MenuItem>
                <MenuItem value="admin">
                  <Box display="flex" alignItems="center" gap={1}>
                    <AdminPanelSettings fontSize="small" /> Superadmin
                  </Box>
                </MenuItem>
              </TextField>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, pt: 2, gap: 0 }}>
          <Button onClick={handleCloseDialog} color="error" size="small" sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 600 }}>
            Cancel
          </Button>
          <Button
            onClick={handleSave}
            variant="contained"
            disableElevation
            size="small"
            disabled={saving || !formEmployeeId.trim() || !formName.trim()}
            sx={{ minWidth: 100, borderRadius: "8px", textTransform: "none", fontWeight: 700, bgcolor: ACCENT, "&:hover": { bgcolor: "#005bb8" } }}
          >
            Save
          </Button>
        </DialogActions>
      </Dialog>
      {/* Reset Password Dialog */}
      <Dialog
        open={openResetDialog}
        onClose={handleCloseResetDialog}
        maxWidth="sm"
        fullWidth
        PaperProps={{ sx: { borderRadius: "12px", border: "1px solid", borderColor: "divider", backgroundImage: "none" } }}
      >
        <DialogTitle sx={{ pb: 0.5, pt: 3, px: 3 }}>
          <Typography variant="h6" fontWeight={800} sx={{ fontSize: "1.15rem" }}>
            Reset Password
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>
            Set a new password for {resettingUser?.name}.
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ px: 3, "& .MuiOutlinedInput-root": { borderRadius: "8px" } }}>
          <TextField
            label="New Password"
            size="small"
            fullWidth
            required
            type={showResetPassword ? "text" : "password"}
            value={resetPassword}
            onChange={(e) => setResetPassword(e.target.value)}
            helperText="At least 12 characters"
            sx={{ mt: 1 }}
            InputProps={{
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton size="small" onClick={() => setShowResetPassword(!showResetPassword)} edge="end">
                    {showResetPassword ? <VisibilityOff /> : <Visibility />}
                  </IconButton>
                </InputAdornment>
              ),
            }}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, pt: 1, gap: 0 }}>
          <Button onClick={handleCloseResetDialog} color="error" size="small" sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 600 }}>
            Cancel
          </Button>
          <Button
            onClick={handleResetPassword}
            variant="contained"
            disableElevation
            size="small"
            disabled={resetPassword.trim().length < 12}
            sx={{ minWidth: 100, borderRadius: "8px", textTransform: "none", fontWeight: 700, bgcolor: ACCENT, "&:hover": { bgcolor: "#005bb8" } }}
          >
            Reset
          </Button>
        </DialogActions>
      </Dialog>
      {/* Deactivate Confirmation Dialog */}
      <Dialog
        open={openDeactivateDialog}
        onClose={handleCloseDeactivateDialog}
        maxWidth="sm"
        fullWidth
        PaperProps={{ sx: { borderRadius: "12px", border: "1px solid", borderColor: "divider", backgroundImage: "none" } }}
      >
        <DialogTitle sx={{ fontWeight: 800, fontSize: "1.15rem", pt: 3, px: 3 }}>
          <Box display="flex" alignItems="center" gap={1}>
            <Warning color="error" fontSize="small" />
            Confirm Deactivation
          </Box>
        </DialogTitle>
        <DialogContent sx={{ px: 3, "& .MuiOutlinedInput-root": { borderRadius: "8px" } }}>
          <Stack spacing={2}>
            <Alert severity="error" sx={{ borderRadius: "8px" }}>
              This will deactivate the account — the user will no longer be able to log in. Please type the employee's name to confirm.
            </Alert>
            <Box>
              <Typography variant="body2" color="text.secondary" gutterBottom>
                Employee to deactivate: <strong>{deactivatingUser?.name}</strong>
              </Typography>
            </Box>
            <TextField
              label="Type employee name to confirm"
              size="small"
              fullWidth
              value={deactivateConfirmName}
              onChange={(e) => setDeactivateConfirmName(e.target.value)}
              placeholder={deactivatingUser?.name}
              error={deactivateConfirmName.length > 0 && deactivateConfirmName.trim() !== deactivatingUser?.name.trim()}
              helperText={
                deactivateConfirmName.length > 0 && deactivateConfirmName.trim() !== deactivatingUser?.name.trim()
                  ? "Name does not match"
                  : ""
              }
            />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5, gap: 0 }}>
          <Button onClick={handleCloseDeactivateDialog} color="inherit" size="small" sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 600 }}>
            Cancel
          </Button>
          <Button
            onClick={handleDeactivate}
            variant="contained"
            disableElevation
            color="error"
            size="small"
            sx={{ borderRadius: "8px", textTransform: "none", fontWeight: 700 }}
            disabled={deactivateConfirmName.trim() !== deactivatingUser?.name.trim()}
          >
            Deactivate
          </Button>
        </DialogActions>
      </Dialog>
      {alertDialogEl}
    </ProtectedRoute>
  );
};

export default ManageMember;
