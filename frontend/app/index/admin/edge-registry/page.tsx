'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Dialog, DialogActions,
  DialogContent, DialogTitle, Grid, MenuItem, Stack, Switch, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import KeyIcon from '@mui/icons-material/Key';
import MemoryIcon from '@mui/icons-material/Memory';
import ProtectedRoute from '@/components/ProtectedRoute';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import { useAlertDialog } from '@/components/AlertDialog';
import { aiFetch } from '@/lib/aiAuth';
import { edgeRegistryApi, type RegistryEdge } from '@/lib/edgeRegistryApi';

interface ProjectOption { project_key: string; name: string }

const toKey = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export default function EdgeRegistryPage() {
  const { showAlert, showConfirm, dialog: alertDialog } = useAlertDialog();
  const [edges, setEdges] = useState<RegistryEdge[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyKey, setBusyKey] = useState('');
  const [search, setSearch] = useState('');
  const [registerOpen, setRegisterOpen] = useState(false);
  const [token, setToken] = useState('');
  const [form, setForm] = useState({ name: '', edge_key: '', edge_model: '', serial_number: '', device_type: 'computer_runtime', project_key: '' });

  const load = useCallback(async () => {
    try {
      const [edgeRows, projectResponse] = await Promise.all([
        edgeRegistryApi.list(),
        aiFetch('/projects?limit=200&offset=0'),
      ]);
      const projectBody = await projectResponse.json();
      setEdges(edgeRows);
      setProjects(Array.isArray(projectBody?.data) ? projectBody.data : []);
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to load Edge Registry.');
    } finally {
      setLoading(false);
    }
  }, [showAlert]);

  useEffect(() => { void load(); }, [load]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return edges;
    return edges.filter((edge) => [edge.name, edge.edge_key, edge.edge_model, edge.serial_number, edge.project_name]
      .some((value) => String(value || '').toLowerCase().includes(query)));
  }, [edges, search]);

  const run = async (edgeKey: string, action: () => Promise<unknown>) => {
    setBusyKey(edgeKey);
    try { await action(); await load(); }
    catch (error) { await showAlert(error instanceof Error ? error.message : 'Operation failed.'); }
    finally { setBusyKey(''); }
  };

  const register = async () => {
    if (!form.name.trim() || !form.edge_key.trim() || !form.edge_model.trim() || !form.serial_number.trim()) return;
    setBusyKey('register');
    try {
      const result = await edgeRegistryApi.register(form);
      setRegisterOpen(false);
      setToken(result.token || '');
      setForm({ name: '', edge_key: '', edge_model: '', serial_number: '', device_type: 'computer_runtime', project_key: '' });
      await load();
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to register Edge.');
    } finally { setBusyKey(''); }
  };

  return (
    <ProtectedRoute requireSystemAdmin>
      <Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2} mb={3}>
          <Box>
            <Typography variant="h5" fontWeight={800}>Edge Registry</Typography>
            <Typography variant="body2" color="text.secondary">Register hardware centrally, control access, and assign each Edge to a project.</Typography>
          </Box>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setRegisterOpen(true)}>Register Edge</Button>
        </Stack>
        <TextField fullWidth size="small" label="Search by name, key, model, serial number, or project" value={search} onChange={(event) => setSearch(event.target.value)} sx={{ mb: 2 }} />
        {loading ? <CenteredSpinner size={30} /> : filtered.length === 0 ? (
          <Alert severity="info">No Edge devices match this view.</Alert>
        ) : (
          <Grid container spacing={2}>
            {filtered.map((edge) => {
              const disabled = edge.access_status === 'disabled';
              return (
                <Grid key={edge.id} size={{ xs: 12, lg: 6 }}>
                  <Card variant="outlined" sx={{ height: '100%', opacity: disabled ? 0.72 : 1 }}>
                    <CardContent>
                      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
                        <Stack direction="row" gap={1.25} minWidth={0}>
                          <MemoryIcon color={edge.status === 'online' ? 'success' : 'disabled'} />
                          <Box minWidth={0}>
                            <Typography fontWeight={750} noWrap>{edge.name}</Typography>
                            <Typography variant="caption" color="text.secondary">{edge.edge_model} · SN {edge.serial_number || '—'}</Typography>
                          </Box>
                        </Stack>
                        <Stack direction="row" gap={0.5}>
                          <Chip size="small" label={edge.status || 'offline'} color={edge.status === 'online' ? 'success' : 'default'} />
                          <Chip size="small" label={disabled ? 'Access disabled' : 'Access active'} color={disabled ? 'error' : 'success'} variant="outlined" />
                        </Stack>
                      </Stack>
                      <Stack direction="row" gap={0.75} flexWrap="wrap" useFlexGap mt={2}>
                        <Chip size="small" label={edge.edge_key} />
                        <Chip size="small" label={edge.device_type} variant="outlined" />
                        {edge.app_version && <Chip size="small" label={`Agent ${edge.app_version}`} variant="outlined" />}
                      </Stack>
                      <TextField
                        select fullWidth size="small" label="Assigned project" value={edge.project_key || ''} sx={{ mt: 2 }}
                        disabled={busyKey === edge.edge_key}
                        onChange={(event) => void run(edge.edge_key, () => event.target.value
                          ? edgeRegistryApi.assign(edge.edge_key, event.target.value)
                          : edgeRegistryApi.unassign(edge.edge_key))}
                      >
                        <MenuItem value=""><em>Unassigned</em></MenuItem>
                        {projects.map((project) => <MenuItem key={project.project_key} value={project.project_key}>{project.name}</MenuItem>)}
                      </TextField>
                      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} mt={2} gap={1}>
                        <Stack direction="row" alignItems="center">
                          <Switch
                            checked={!disabled}
                            disabled={busyKey === edge.edge_key}
                            onChange={(_, checked) => void run(edge.edge_key, () => edgeRegistryApi.setAccess(edge.edge_key, checked ? 'active' : 'disabled'))}
                            inputProps={{ 'aria-label': `API access for ${edge.name}` }}
                          />
                          <Typography variant="body2">Allow device access</Typography>
                        </Stack>
                        <Stack direction="row" gap={1}>
                          <Button size="small" startIcon={<KeyIcon />} disabled={busyKey === edge.edge_key} onClick={async () => {
                            if (!(await showConfirm(`Rotate token for ${edge.name}? The current token will stop working immediately.`))) return;
                            await run(edge.edge_key, async () => { const result = await edgeRegistryApi.rotateToken(edge.edge_key); setToken(result.token || ''); });
                          }}>Rotate token</Button>
                          <Button size="small" color="error" startIcon={<DeleteOutlineIcon />} disabled={busyKey === edge.edge_key} onClick={async () => {
                            if (!(await showConfirm(`Delete ${edge.name} from the registry? This cannot be undone.`))) return;
                            await run(edge.edge_key, () => edgeRegistryApi.remove(edge.edge_key));
                          }}>Delete</Button>
                        </Stack>
                      </Stack>
                    </CardContent>
                  </Card>
                </Grid>
              );
            })}
          </Grid>
        )}

        <Dialog open={registerOpen} onClose={() => setRegisterOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>Register Edge Hardware</DialogTitle>
          <DialogContent sx={{ pt: '12px !important' }}>
            <Stack spacing={2}>
              <TextField label="Edge name" required value={form.name} onChange={(event) => setForm((value) => ({ ...value, name: event.target.value, edge_key: toKey(event.target.value) }))} />
              <TextField label="Edge key" required value={form.edge_key} onChange={(event) => setForm((value) => ({ ...value, edge_key: toKey(event.target.value) }))} helperText="Stable identifier used by the Edge Agent" />
              <TextField label="Edge model" required value={form.edge_model} onChange={(event) => setForm((value) => ({ ...value, edge_model: event.target.value }))} placeholder="e.g. NVIDIA Jetson Orin Nano" />
              <TextField label="Serial number" required value={form.serial_number} onChange={(event) => setForm((value) => ({ ...value, serial_number: event.target.value.trim() }))} helperText="Must be unique across active registry records" />
              <TextField select label="Device type" value={form.device_type} onChange={(event) => setForm((value) => ({ ...value, device_type: event.target.value }))}>
                <MenuItem value="computer_runtime">Computer Runtime</MenuItem><MenuItem value="mobile">Mobile</MenuItem>
              </TextField>
              <TextField select label="Initial project (optional)" value={form.project_key} onChange={(event) => setForm((value) => ({ ...value, project_key: event.target.value }))}>
                <MenuItem value=""><em>Leave unassigned</em></MenuItem>
                {projects.map((project) => <MenuItem key={project.project_key} value={project.project_key}>{project.name}</MenuItem>)}
              </TextField>
            </Stack>
          </DialogContent>
          <DialogActions><Button onClick={() => setRegisterOpen(false)}>Cancel</Button><Button variant="contained" onClick={() => void register()} disabled={busyKey === 'register'}>Register</Button></DialogActions>
        </Dialog>
        <Dialog open={Boolean(token)} onClose={() => setToken('')} maxWidth="sm" fullWidth>
          <DialogTitle>One-time Edge Token</DialogTitle>
          <DialogContent><Alert severity="warning" sx={{ mb: 2 }}>Copy this token now. It cannot be displayed again.</Alert><TextField fullWidth multiline value={token} slotProps={{ input: { readOnly: true } }} /></DialogContent>
          <DialogActions><Button startIcon={<ContentCopyIcon />} onClick={() => navigator.clipboard.writeText(token)}>Copy</Button><Button variant="contained" onClick={() => setToken('')}>Done</Button></DialogActions>
        </Dialog>
        {alertDialog}
      </Box>
    </ProtectedRoute>
  );
}
