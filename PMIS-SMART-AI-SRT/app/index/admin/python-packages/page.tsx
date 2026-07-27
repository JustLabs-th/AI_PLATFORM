'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  InputAdornment,
  Paper,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import SearchIcon from '@mui/icons-material/Search';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import ProtectedRoute from '@/components/ProtectedRoute';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import { useAlertDialog } from '@/components/AlertDialog';
import { aiFetch } from '@/lib/aiAuth';

interface PythonPackage {
  name: string;
  display_name: string;
  description: string;
  version_constraint?: string;
  allowed: boolean;
  added_by?: string;
  created_at: string;
  updated_at: string;
}

interface PackageSettings {
  max_packages_per_workflow: number;
  allow_unlisted: boolean;
}

interface PackageForm {
  name: string;
  display_name: string;
  description: string;
  version_constraint: string;
  allowed: boolean;
}

const emptyForm = (): PackageForm => ({
  name: '',
  display_name: '',
  description: '',
  version_constraint: '',
  allowed: true,
});

const unwrap = <T,>(body: any): T => body?.data ?? body;

async function adminRequest<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await aiFetch(path, init);
  const text = await response.text();
  let body: any = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { detail: text }; }
  if (!response.ok) {
    const fields = Array.isArray(body?.errors)
      ? body.errors.map((item: { location?: string; message?: string }) =>
        [item.location, item.message].filter(Boolean).join(': ')).join(' · ')
      : '';
    throw new Error(fields || body?.detail || body?.title || body?.message || `Request failed (${response.status})`);
  }
  return unwrap<T>(body);
}

export default function PythonPackageRegistryPage() {
  const { showAlert, showConfirm, dialog: alertDialog } = useAlertDialog();
  const [packages, setPackages] = useState<PythonPackage[]>([]);
  const [settings, setSettings] = useState<PackageSettings>({
    max_packages_per_workflow: 20,
    allow_unlisted: false,
  });
  const [search, setSearch] = useState('');
  const [showDisabled, setShowDisabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [packageOpen, setPackageOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [form, setForm] = useState<PackageForm>(emptyForm);
  const [settingsForm, setSettingsForm] = useState<PackageSettings>(settings);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [packageList, packageSettings] = await Promise.all([
        adminRequest<PythonPackage[]>('/admin/python-packages'),
        adminRequest<PackageSettings>('/admin/package-settings'),
      ]);
      setPackages(packageList || []);
      setSettings(packageSettings);
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to load package registry.');
    } finally {
      setLoading(false);
    }
  }, [showAlert]);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return packages.filter((item) =>
      (showDisabled || item.allowed) &&
      (!query ||
        item.name.toLowerCase().includes(query) ||
        item.display_name.toLowerCase().includes(query) ||
        item.description.toLowerCase().includes(query)));
  }, [packages, search, showDisabled]);

  const openCreate = () => {
    setEditingName(null);
    setForm(emptyForm());
    setPackageOpen(true);
  };

  const openEdit = (item: PythonPackage) => {
    setEditingName(item.name);
    setForm({
      name: item.name,
      display_name: item.display_name,
      description: item.description,
      version_constraint: item.version_constraint || '',
      allowed: item.allowed,
    });
    setPackageOpen(true);
  };

  const savePackage = async () => {
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const payload = {
        display_name: form.display_name.trim(),
        description: form.description.trim(),
        version_constraint: form.version_constraint.trim(),
        allowed: form.allowed,
      };
      if (editingName) {
        await adminRequest(`/admin/python-packages/${encodeURIComponent(editingName)}`, {
          method: 'PUT',
          body: payload,
        });
      } else {
        await adminRequest('/admin/python-packages', {
          method: 'POST',
          body: { name: form.name.trim().toLowerCase(), ...payload },
        });
      }
      setPackageOpen(false);
      await load();
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to save package.');
    } finally {
      setSaving(false);
    }
  };

  const toggleAllowed = async (item: PythonPackage, allowed: boolean) => {
    setSaving(true);
    try {
      const updated = await adminRequest<PythonPackage>(
        `/admin/python-packages/${encodeURIComponent(item.name)}`,
        {
          method: 'PUT',
          body: {
            display_name: item.display_name,
            description: item.description,
            version_constraint: item.version_constraint || '',
            allowed,
          },
        },
      );
      setPackages((current) => current.map((entry) => entry.name === item.name ? updated : entry));
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to update package.');
    } finally {
      setSaving(false);
    }
  };

  const removePackage = async (item: PythonPackage) => {
    if (!(await showConfirm(`Remove "${item.name}" from the package registry? Existing published workflow versions will not be changed.`))) return;
    setSaving(true);
    try {
      await adminRequest(`/admin/python-packages/${encodeURIComponent(item.name)}`, { method: 'DELETE' });
      setPackages((current) => current.filter((entry) => entry.name !== item.name));
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to remove package.');
    } finally {
      setSaving(false);
    }
  };

  const openSettings = () => {
    setSettingsForm(settings);
    setSettingsOpen(true);
  };

  const saveSettings = async () => {
    if (settingsForm.max_packages_per_workflow < 1) return;
    setSaving(true);
    try {
      const updated = await adminRequest<PackageSettings>('/admin/package-settings', {
        method: 'PUT',
        body: settingsForm,
      });
      setSettings(updated);
      setSettingsOpen(false);
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to update package settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ProtectedRoute requireSystemAdmin>
      <Box>
        <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" gap={2} mb={2.5}>
          <Box>
            <Typography variant="h5" fontWeight={850}>Python Package Registry</Typography>
            <Typography variant="body2" color="text.secondary">
              Control packages and versions available to workflow authors.
            </Typography>
          </Box>
          <Stack direction="row" gap={1}>
            <Button variant="outlined" startIcon={<SettingsOutlinedIcon />} onClick={openSettings}>Settings</Button>
            <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>Add package</Button>
          </Stack>
        </Stack>

        <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }}>
            <TextField
              size="small"
              placeholder="Search packages"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              sx={{ flex: 1, maxWidth: 520 }}
              InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
            />
            <FormControlLabel
              control={<Switch checked={showDisabled} onChange={(_, checked) => setShowDisabled(checked)} />}
              label="Show disabled"
            />
            <Tooltip title="Refresh">
              <IconButton onClick={() => void load()}><RefreshIcon /></IconButton>
            </Tooltip>
          </Stack>
        </Paper>

        <Stack direction="row" gap={1} mb={1.5} flexWrap="wrap">
          <Chip label={`${packages.length} packages`} />
          <Chip color="success" variant="outlined" label={`${packages.filter((item) => item.allowed).length} allowed`} />
          <Chip color="default" variant="outlined" label={`${packages.filter((item) => !item.allowed).length} disabled`} />
          <Chip variant="outlined" label={`Maximum ${settings.max_packages_per_workflow} per workflow`} />
          {settings.allow_unlisted && <Chip color="warning" label="Unlisted packages allowed" />}
        </Stack>

        {!loading && filtered.length === 0 ? (
          <Paper variant="outlined" sx={{ py: 9, textAlign: 'center' }}>
            <Inventory2OutlinedIcon sx={{ fontSize: 46, color: 'text.disabled' }} />
            <Typography mt={1} color="text.secondary">No packages found.</Typography>
          </Paper>
        ) : (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(330px, 1fr))', gap: 1.5 }}>
            {filtered.map((item) => (
              <Paper key={item.name} variant="outlined" sx={{ p: 2, opacity: item.allowed ? 1 : 0.65 }}>
                <Stack direction="row" justifyContent="space-between" gap={1}>
                  <Box minWidth={0}>
                    <Stack direction="row" gap={0.75} alignItems="center">
                      <Typography fontWeight={800} noWrap>{item.display_name || item.name}</Typography>
                      <Chip size="small" color={item.allowed ? 'success' : 'default'} label={item.allowed ? 'Allowed' : 'Disabled'} />
                    </Stack>
                    <Typography fontFamily="monospace" fontSize={11} color="text.secondary">{item.name}</Typography>
                  </Box>
                  <Switch
                    size="small"
                    checked={item.allowed}
                    disabled={saving}
                    onChange={(_, checked) => void toggleAllowed(item, checked)}
                  />
                </Stack>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1, minHeight: 40 }}>
                  {item.description || 'No description.'}
                </Typography>
                <Chip
                  size="small"
                  variant="outlined"
                  label={item.version_constraint || 'Any approved version'}
                  sx={{ mt: 1, fontFamily: 'monospace' }}
                />
                <Stack direction="row" justifyContent="flex-end" mt={1}>
                  <IconButton size="small" title="Edit package" onClick={() => openEdit(item)}>
                    <EditOutlinedIcon fontSize="small" />
                  </IconButton>
                  <IconButton size="small" color="error" title="Remove package" onClick={() => void removePackage(item)}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Stack>
              </Paper>
            ))}
          </Box>
        )}

        <Dialog open={packageOpen} onClose={() => !saving && setPackageOpen(false)} fullWidth maxWidth="sm">
          <DialogTitle component="div">{editingName ? 'Edit package' : 'Add package'}</DialogTitle>
          <DialogContent dividers>
            <Stack gap={2}>
              <TextField
                label="Package name"
                required
                value={form.name}
                disabled={Boolean(editingName)}
                onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                helperText="Canonical PyPI name, for example opencv-python-headless"
              />
              <TextField label="Display name" value={form.display_name} onChange={(event) => setForm((current) => ({ ...current, display_name: event.target.value }))} />
              <TextField
                label="Version constraint"
                placeholder=">=4.8,<5"
                value={form.version_constraint}
                onChange={(event) => setForm((current) => ({ ...current, version_constraint: event.target.value }))}
                helperText="Examples: ==2.4.1, >=2.4,<3, ~=2.4.1"
              />
              <TextField label="Description" multiline minRows={3} value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} />
              <FormControlLabel
                control={<Switch checked={form.allowed} onChange={(_, checked) => setForm((current) => ({ ...current, allowed: checked }))} />}
                label="Allow workflows to use this package"
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button color="inherit" onClick={() => setPackageOpen(false)} disabled={saving}>Cancel</Button>
            <Button variant="contained" onClick={() => void savePackage()} disabled={saving || !form.name.trim()}>Save</Button>
          </DialogActions>
        </Dialog>

        <Dialog open={settingsOpen} onClose={() => !saving && setSettingsOpen(false)} fullWidth maxWidth="sm">
          <DialogTitle component="div">Package Settings</DialogTitle>
          <DialogContent dividers>
            <Stack gap={2}>
              <TextField
                label="Maximum packages per workflow"
                type="number"
                value={settingsForm.max_packages_per_workflow}
                onChange={(event) => setSettingsForm((current) => ({
                  ...current,
                  max_packages_per_workflow: Math.max(1, Number(event.target.value) || 1),
                }))}
                inputProps={{ min: 1 }}
              />
              <FormControlLabel
                control={<Switch checked={settingsForm.allow_unlisted} onChange={(_, checked) => setSettingsForm((current) => ({ ...current, allow_unlisted: checked }))} />}
                label="Allow packages not listed in the registry"
              />
              {settingsForm.allow_unlisted && (
                <Alert severity="warning">
                  Workflow authors will be able to request packages that have not been reviewed by an administrator.
                </Alert>
              )}
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button color="inherit" onClick={() => setSettingsOpen(false)} disabled={saving}>Cancel</Button>
            <Button variant="contained" onClick={() => void saveSettings()} disabled={saving}>Save settings</Button>
          </DialogActions>
        </Dialog>

        {(loading || saving) && <CenteredSpinner />}
        {alertDialog}
      </Box>
    </ProtectedRoute>
  );
}
