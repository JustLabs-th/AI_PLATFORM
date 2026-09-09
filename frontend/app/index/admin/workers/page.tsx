'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Grid, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Typography,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import DnsOutlinedIcon from '@mui/icons-material/DnsOutlined';
import ProtectedRoute from '@/components/ProtectedRoute';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import { aiFetch } from '@/lib/aiAuth';

interface Worker {
  id: string;
  worker_key: string;
  worker_type: string;
  status: 'idle' | 'busy' | 'offline' | string;
  last_heartbeat?: string;
  created_at: string;
}

const ONLINE_WINDOW_MS = 90_000;

function isConnected(worker: Worker, referenceNow: number): boolean {
  if (!worker.last_heartbeat) return false;
  const heartbeat = Date.parse(worker.last_heartbeat);
  const age = referenceNow - heartbeat;
  return Number.isFinite(heartbeat) && age >= 0 && age <= ONLINE_WINDOW_MS;
}

function heartbeatText(value?: string): string {
  if (!value) return 'Never';
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  return `${Math.floor(seconds / 3600)}h ago`;
}

export default function WorkerMonitorPage() {
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async (background = false) => {
    if (background) setRefreshing(true);
    try {
      // A unique URL prevents browser/proxy caches from preserving an old
      // heartbeat while this screen is polling the workers API.
      const response = await aiFetch(`/workers?_=${Date.now()}`);
      if (!response.ok) throw new Error(`Worker API returned ${response.status}`);
      const body = await response.json();
      setWorkers(Array.isArray(body?.data) ? body.data : []);
      setError('');
      setNow(Date.now());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to load workers.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const refreshId = window.setInterval(() => void load(true), 10_000);
    const clockId = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => { window.clearInterval(refreshId); window.clearInterval(clockId); };
  }, [load]);

  const referenceNow = useMemo(() => {
    const latestHeartbeat = Math.max(
      ...workers.map((worker) => Date.parse(worker.last_heartbeat || '')).filter(Number.isFinite),
      0,
    );
    // Browser clocks on factory PCs are not always synchronized. When the
    // local clock differs materially from a heartbeat that has just arrived,
    // anchor relative ages to that freshest heartbeat instead. Older workers
    // are still compared against it, so genuinely stale rows remain offline.
    return latestHeartbeat > 0 && Math.abs(now - latestHeartbeat) > 5 * 60_000
      ? latestHeartbeat
      : now;
  }, [workers, now]);

  const counts = useMemo(() => {
    const connected = workers.filter((worker) => isConnected(worker, referenceNow));
    return {
      total: workers.length,
      connected: connected.length,
      busy: connected.filter((worker) => worker.status === 'busy').length,
      offline: workers.length - connected.length,
    };
  }, [workers, referenceNow]);

  const cards = [
    { label: 'Registered', value: counts.total, color: 'text.primary' },
    { label: 'Connected', value: counts.connected, color: 'success.main' },
    { label: 'Busy', value: counts.busy, color: 'warning.main' },
    { label: 'Offline', value: counts.offline, color: 'text.secondary' },
  ];

  return (
    <ProtectedRoute requireSystemAdmin>
      <Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" gap={2} mb={3}>
          <Box>
            <Typography variant="h5" fontWeight={800}>Worker Monitor</Typography>
            <Typography variant="body2" color="text.secondary">
              Training workers currently connected to the platform. Status refreshes every 10 seconds.
            </Typography>
          </Box>
          <Button startIcon={<RefreshIcon />} variant="outlined" disabled={refreshing} onClick={() => void load(true)}>
            Refresh
          </Button>
        </Stack>

        <Grid container spacing={2} mb={3}>
          {cards.map((card) => (
            <Grid key={card.label} size={{ xs: 6, md: 3 }}>
              <Card variant="outlined"><CardContent>
                <Typography variant="body2" color="text.secondary">{card.label}</Typography>
                <Typography variant="h4" fontWeight={800} color={card.color}>{card.value}</Typography>
              </CardContent></Card>
            </Grid>
          ))}
        </Grid>

        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {loading ? <CenteredSpinner size={30} /> : (
          <TableContainer component={Card} variant="outlined">
            <Table size="small">
              <TableHead><TableRow>
                <TableCell>Worker</TableCell><TableCell>Type</TableCell>
                <TableCell>Status</TableCell><TableCell>Last heartbeat</TableCell>
              </TableRow></TableHead>
              <TableBody>
                {workers.length === 0 ? (
                  <TableRow><TableCell colSpan={4} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                    No workers have registered yet.
                  </TableCell></TableRow>
                ) : workers.map((worker) => {
                  const connected = isConnected(worker, referenceNow);
                  const label = connected ? worker.status : 'offline';
                  return (
                    <TableRow key={worker.id} hover>
                      <TableCell><Stack direction="row" alignItems="center" gap={1}>
                        <DnsOutlinedIcon color={connected ? 'success' : 'disabled'} fontSize="small" />
                        <Typography variant="body2" fontWeight={700}>{worker.worker_key}</Typography>
                      </Stack></TableCell>
                      <TableCell>{worker.worker_type}</TableCell>
                      <TableCell><Chip size="small" label={label} color={label === 'busy' ? 'warning' : connected ? 'success' : 'default'} /></TableCell>
                      <TableCell title={worker.last_heartbeat ? new Date(worker.last_heartbeat).toLocaleString() : undefined}>
                        {heartbeatText(worker.last_heartbeat)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Box>
    </ProtectedRoute>
  );
}
