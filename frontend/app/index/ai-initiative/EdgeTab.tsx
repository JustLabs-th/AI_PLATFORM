'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Box, Button, Card, CardContent, Chip, Dialog, DialogActions, DialogContent,
  DialogTitle, Grid, IconButton, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import RefreshIcon from '@mui/icons-material/Refresh';
import KeyIcon from '@mui/icons-material/Key';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import MemoryIcon from '@mui/icons-material/Memory';
import VideocamIcon from '@mui/icons-material/Videocam';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import { aiFetch } from '@/lib/aiAuth';
import { workflowApi, type EdgeCamera } from '@/lib/workflowApi';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import { useAlertDialog } from '@/components/AlertDialog';

interface EdgeDevice {
  id: string;
  project_id: string;
  edge_key: string;
  name: string;
  device_type?: string;
  platform?: string;
  app_version?: string;
  status?: string;
  last_heartbeat_at?: string | null;
  last_heartbeat_meta?: string | Record<string, unknown> | null;
  created_at: string;
  cameras?: EdgeCamera[];
}

const heartbeatText = (iso?: string | null) => {
  if (!iso) return 'Never';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
};

const heartbeatMeta = (value: EdgeDevice['last_heartbeat_meta']): any => {
  if (!value) return {};
  if (typeof value === 'object') return value;
  try {
    const decoded = window.atob(value);
    return JSON.parse(decoded);
  } catch {
    try { return JSON.parse(value); } catch { return {}; }
  }
};

const keyFromName = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');

export default function EdgeTab({ projectKey, visible }: { projectKey: string; visible?: boolean }) {
  const { showAlert, showConfirm, dialog: alertDialog } = useAlertDialog();
  const [edges, setEdges] = useState<EdgeDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [edgeKey, setEdgeKey] = useState('');
  const [name, setName] = useState('');
  const [deviceType, setDeviceType] = useState('computer_runtime');
  const [saving, setSaving] = useState(false);
  const [issuedToken, setIssuedToken] = useState('');
  const [propertiesEdge, setPropertiesEdge] = useState<EdgeDevice | null>(null);
  const [serverUrl, setServerUrl] = useState('/api/ai');

  useEffect(() => {
    setServerUrl(`${window.location.origin}/api/ai`);
  }, []);

  const copyValue = (value: string) => navigator.clipboard.writeText(value);

  const fetchEdges = useCallback(async () => {
    try {
      const res = await aiFetch(`/projects/${projectKey}/edges`);
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to load edge devices');
      const rows: EdgeDevice[] = Array.isArray(body?.data) ? body.data : [];
      const detailed = await Promise.all(rows.map(async (edge) => {
        try {
          const detail = await workflowApi.getEdge(projectKey, edge.edge_key);
          const uniqueCameras = Array.from(
            new Map((Array.isArray(detail.cameras) ? detail.cameras : [])
              .map((camera) => [camera.camera_key, camera])).values(),
          );
          return { ...edge, cameras: uniqueCameras };
        } catch {
          // Keep the fleet usable while an older backend (without GET edge
          // detail) is rolling out; the next refresh fills cameras in.
          return edge;
        }
      }));
      setEdges(detailed);
    } catch (error: any) {
      await showAlert(error?.message || 'Failed to load edge devices.');
    } finally {
      setLoading(false);
    }
  }, [projectKey, showAlert]);

  useEffect(() => {
    if (visible === false) return;
    setLoading(true);
    void fetchEdges();
    const timer = window.setInterval(fetchEdges, 12000);
    return () => window.clearInterval(timer);
  }, [visible, fetchEdges]);

  const openCreate = () => {
    setEdgeKey('');
    setName('');
    setDeviceType('computer_runtime');
    setCreateOpen(true);
  };

  const createEdge = async () => {
    if (!edgeKey.trim() || !name.trim()) return;
    setSaving(true);
    try {
      const res = await aiFetch(`/projects/${projectKey}/edges`, {
        method: 'POST',
        body: { edge_key: edgeKey.trim(), name: name.trim(), device_type: deviceType },
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body?.detail || body?.title || 'Failed to register edge');
      setCreateOpen(false);
      setIssuedToken(body?.data?.token || body?.token || '');
      await fetchEdges();
    } catch (error: any) {
      await showAlert(error?.message || 'Failed to register edge.');
    } finally {
      setSaving(false);
    }
  };

  const rotateToken = async (edge: EdgeDevice) => {
    if (!(await showConfirm(`Rotate token for "${edge.name}"? The current token will stop working immediately.`))) return;
    const res = await aiFetch(`/projects/${projectKey}/edges/${encodeURIComponent(edge.edge_key)}/rotate-token`, { method: 'POST' });
    const body = await res.json();
    if (!res.ok) {
      await showAlert(body?.detail || body?.title || 'Failed to rotate token.');
      return;
    }
    setIssuedToken(body?.data?.token || body?.token || '');
  };

  const deleteEdge = async (edge: EdgeDevice) => {
    if (!(await showConfirm(`Delete "${edge.name}" and all of its cameras? This cannot be undone.`))) return;
    const res = await aiFetch(`/projects/${projectKey}/edges/${encodeURIComponent(edge.edge_key)}`, { method: 'DELETE' });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      await showAlert(body?.detail || body?.title || 'Failed to delete edge.');
      return;
    }
    await fetchEdges();
  };

  return (
    <Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
        <Box>
          <Typography variant="h6" fontWeight={700}>Edge Devices</Typography>
          <Typography variant="body2" color="text.secondary">
            Register and monitor devices connected to this project.
          </Typography>
        </Box>
        <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>Register Edge</Button>
      </Stack>
      {loading ? <CenteredSpinner size={28} /> : edges.length === 0 ? (
        <Box sx={{ py: 10, textAlign: 'center', border: '1px dashed', borderColor: 'divider', borderRadius: 2 }}>
          <MemoryIcon sx={{ fontSize: 48, color: 'text.disabled', mb: 1 }} />
          <Typography color="text.secondary">No edge devices registered yet.</Typography>
        </Box>
      ) : (
        <Grid container spacing={2}>
          {edges.map((edge) => {
            const online = edge.status?.toLowerCase() === 'online';
            const health = heartbeatMeta(edge.last_heartbeat_meta);
            const resources = health.resources || {};
            const toolHealth = Array.isArray(health.tool_health) ? health.tool_health : [];
            const ramPercent = resources.ram_total_bytes
              ? Math.round(resources.ram_used_bytes * 100 / resources.ram_total_bytes) : null;
            return (
              <Grid
                key={edge.id}
                size={{
                  xs: 12,
                  sm: 6,
                  lg: 4
                }}>
                <Card variant="outlined" sx={{ height: '100%', borderRadius: 2 }}>
                  <CardContent>
                    <Stack direction="row" justifyContent="space-between" alignItems="flex-start">
                      <Stack direction="row" spacing={1.25} minWidth={0}>
                        <MemoryIcon color={online ? 'success' : 'disabled'} />
                        <Box minWidth={0}>
                          <Typography fontWeight={700} noWrap>{edge.name}</Typography>
                          <Typography variant="caption" color="text.secondary">{edge.edge_key}</Typography>
                        </Box>
                      </Stack>
                      <Stack direction="row" spacing={0.25} alignItems="center">
                        <Chip size="small" label={online ? 'Online' : edge.status || 'Offline'} color={online ? 'success' : 'default'} />
                        <IconButton
                          size="small"
                          title="Edge properties"
                          aria-label={`Properties for ${edge.name}`}
                          onClick={() => setPropertiesEdge(edge)}
                        >
                          <MoreVertIcon fontSize="small" />
                        </IconButton>
                      </Stack>
                    </Stack>
                    <Stack direction="row" spacing={0.75} sx={{ mt: 2, mb: 1 }}>
                      <Chip size="small" variant="outlined" label={edge.device_type || 'computer_runtime'} />
                      {edge.app_version && <Chip size="small" variant="outlined" label={`Agent ${edge.app_version}`} />}
                    </Stack>
                    {edge.platform && <Typography variant="caption" color="text.secondary" display="block">{edge.platform}</Typography>}
                    <Typography variant="caption" color="text.secondary">
                      Last heartbeat: {heartbeatText(edge.last_heartbeat_at)}
                    </Typography>
                    {health.hostname && <Typography variant="caption" color="text.secondary" display="block">Host: {health.hostname}</Typography>}
                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ mt: 1 }}>
                      {Number.isFinite(resources.cpu_percent) && <Chip size="small" label={`CPU ${Math.round(resources.cpu_percent)}%`} />}
                      {ramPercent !== null && <Chip size="small" label={`RAM ${ramPercent}%`} />}
                      {Number.isFinite(resources.gpu_percent) && <Chip size="small" label={`GPU ${Math.round(resources.gpu_percent)}%`} />}
                      {Number.isFinite(resources.temperature_c) && resources.temperature_c > 0 && <Chip size="small" label={`${Math.round(resources.temperature_c)}°C`} />}
                    </Stack>
                    {toolHealth.length > 0 && (
                      <Box sx={{ mt: 1.25, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                        <Typography variant="caption" fontWeight={700}>Integrations</Typography>
                        <Stack spacing={0.5} mt={0.5}>
                          {toolHealth.map((item: any) => (
                            <Stack key={`${item.kind}:${item.tool_key}`} direction="row" justifyContent="space-between">
                              <Typography variant="caption">{String(item.kind).toUpperCase()} · {item.tool_key}</Typography>
                              <Chip size="small" label={item.status || 'unknown'} color={item.status === 'healthy' ? 'success' : 'error'} sx={{ height: 20, fontSize: '0.65rem' }} />
                            </Stack>
                          ))}
                        </Stack>
                      </Box>
                    )}
                    <Box sx={{ mt: 1.5, pt: 1.25, borderTop: '1px solid', borderColor: 'divider' }}>
                      <Stack direction="row" alignItems="center" spacing={0.75} mb={0.75}>
                        <VideocamIcon sx={{ fontSize: 16, color: 'text.secondary' }} />
                        <Typography variant="caption" fontWeight={700}>
                          Cameras {edge.cameras ? `(${edge.cameras.length})` : ''}
                        </Typography>
                      </Stack>
                      {!edge.cameras ? (
                        <Typography variant="caption" color="text.disabled">Camera status unavailable</Typography>
                      ) : edge.cameras.length === 0 ? (
                        <Typography variant="caption" color="text.secondary">No cameras reported</Typography>
                      ) : (
                        <Stack spacing={0.5}>
                          {edge.cameras.map((camera) => {
                            const status = (camera.status || 'unknown').toLowerCase();
                            const isOnline = camera.enabled && ['ok', 'online', 'connected', 'streaming'].includes(status);
                            return (
                              <Stack key={camera.id} direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                                <Typography variant="caption" noWrap title={camera.camera_key}>{camera.camera_key}</Typography>
                                <Chip
                                  size="small"
                                  label={!camera.enabled ? 'Disabled' : status}
                                  color={isOnline ? 'success' : status === 'unknown' ? 'default' : 'error'}
                                  variant={isOnline ? 'filled' : 'outlined'}
                                  sx={{ height: 20, fontSize: '0.65rem' }}
                                />
                              </Stack>
                            );
                          })}
                        </Stack>
                      )}
                    </Box>
                    <Stack direction="row" justifyContent="flex-end" spacing={0.5} mt={1}>
                      <IconButton title="Rotate token" onClick={() => rotateToken(edge)}><RefreshIcon fontSize="small" /></IconButton>
                      <IconButton title="Delete edge" color="error" onClick={() => deleteEdge(edge)}><DeleteIcon fontSize="small" /></IconButton>
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>
            );
          })}
        </Grid>
      )}
      <Dialog open={createOpen} onClose={() => !saving && setCreateOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Register Edge Device</DialogTitle>
        <DialogContent sx={{ pt: '12px !important' }}>
          <Stack spacing={2}>
            <TextField
              label="Name"
              value={name}
              onChange={(event) => {
                const nextName = event.target.value;
                setName(nextName);
                setEdgeKey(keyFromName(nextName));
              }}
              required
            />
            <TextField
              label="Edge Key"
              value={edgeKey}
              required
              helperText="Generated automatically from the edge name"
              InputProps={{ readOnly: true }}
            />
            <TextField select label="Device Type" value={deviceType} onChange={(e) => setDeviceType(e.target.value)}>
              <MenuItem value="computer_runtime">Computer Runtime (PC / Jetson / Raspberry Pi)</MenuItem>
              <MenuItem value="mobile">Mobile (ONNX)</MenuItem>
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setCreateOpen(false)} disabled={saving}>Cancel</Button>
          <Button variant="contained" onClick={createEdge} disabled={saving || !edgeKey.trim() || !name.trim()}>
            Register
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={Boolean(propertiesEdge)} onClose={() => setPropertiesEdge(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Edge Properties</DialogTitle>
        <DialogContent sx={{ pt: '12px !important' }}>
          {propertiesEdge && (
            <Stack spacing={2}>
              {[
                ['Server URL', serverUrl],
                ['Project Key', projectKey],
                ['Edge Name', propertiesEdge.name],
                ['Edge Key', propertiesEdge.edge_key],
              ].map(([label, value]) => (
                <Stack key={label} direction="row" spacing={1} alignItems="center">
                  <TextField
                    label={label}
                    value={value}
                    fullWidth
                    size="small"
                    slotProps={{ input: { readOnly: true } }}
                    sx={{ '& input': { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace' } }}
                  />
                  <IconButton title={`Copy ${label}`} aria-label={`Copy ${label}`} onClick={() => copyValue(value)}>
                    <ContentCopyIcon fontSize="small" />
                  </IconButton>
                </Stack>
              ))}
              <TextField
                label="API Token"
                value="**************"
                fullWidth
                size="small"
                helperText="Tokens are write-only and cannot be displayed again. Rotate it to issue a new token."
                slotProps={{ input: { readOnly: true } }}
              />
              <TextField
                label="Heartbeat Interval"
                value="30 seconds"
                fullWidth
                size="small"
                slotProps={{ input: { readOnly: true } }}
              />
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            color="warning"
            startIcon={<RefreshIcon />}
            onClick={() => {
              if (!propertiesEdge) return;
              const edge = propertiesEdge;
              setPropertiesEdge(null);
              void rotateToken(edge);
            }}
          >
            Rotate Token
          </Button>
          <Button variant="contained" onClick={() => setPropertiesEdge(null)}>Close</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={Boolean(issuedToken)} onClose={() => setIssuedToken('')} maxWidth="sm" fullWidth>
        <DialogTitle>Edge Token</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="warning.main" mb={2}>
            This token is shown only once. Store it securely before closing.
          </Typography>
          <TextField value={issuedToken} fullWidth multiline InputProps={{ readOnly: true }} />
          <Typography component="pre" sx={{ mt: 2, p: 1.5, bgcolor: 'action.hover', borderRadius: 1, fontSize: '0.72rem', whiteSpace: 'pre-wrap' }}>
            {`sudo install -d -m 700 /var/lib/edge-agent
printf '%s' '<TOKEN>' | sudo tee /var/lib/edge-agent/token >/dev/null
sudo chmod 600 /var/lib/edge-agent/token
sudo systemctl restart edge-agent`}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button startIcon={<ContentCopyIcon />} onClick={() => navigator.clipboard.writeText(issuedToken)}>Copy Token</Button>
          <Button variant="contained" startIcon={<KeyIcon />} onClick={() => setIssuedToken('')}>Done</Button>
        </DialogActions>
      </Dialog>
      {alertDialog}
    </Box>
  );
}
