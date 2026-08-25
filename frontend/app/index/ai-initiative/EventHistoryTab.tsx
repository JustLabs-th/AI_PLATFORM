'use client';

import React, { useEffect, useState } from 'react';
import { useAlertDialog } from '@/components/AlertDialog';
import { workflowApi, WorkflowEvent, EventCatalogEntry, EventEvidence } from '@/lib/workflowApi';
import {
  Box,
  Typography,
  Chip,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
  Paper,
  MenuItem,
  Select,
  FormControl,
  InputLabel,
  IconButton,
  Collapse,
} from '@mui/material';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import HistoryIcon from '@mui/icons-material/History';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';

interface EventHistoryTabProps {
  projectKey: string;
  visible?: boolean;
  initialFilter?: { eventType?: string; cameraKey?: string; edgeKey?: string; requestId?: number };
}

function formatDateTime(iso: string): string {
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch {
    return iso;
  }
}

const PERSISTENCE_COLORS: Record<string, 'success' | 'default' | 'warning'> = {
  full_payload: 'success',
  aggregate_only: 'warning',
  none: 'default',
};

const EventRow: React.FC<{ event: WorkflowEvent; projectKey: string }> = ({ event, projectKey }) => {
  const [expanded, setExpanded] = useState(false);
  const [evidence, setEvidence] = useState<EventEvidence[]>([]);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const hasPayload = event.payload !== undefined && event.payload !== null;
  const camera = typeof event.payload?.camera_key === 'string' ? event.payload.camera_key : '—';
  const toggleExpanded = async () => {
    const next = !expanded;
    setExpanded(next);
    if (next && evidence.length === 0) {
      setEvidenceLoading(true);
      try {
        const result = await workflowApi.listEventEvidence(projectKey, event.event_id);
        setEvidence(Array.isArray(result) ? result : []);
      }
      catch (error) { console.error('Fetch Event evidence error:', error); }
      finally { setEvidenceLoading(false); }
    }
  };
  useEffect(() => {
    if (!expanded || evidence.some((item) => item.kind === 'video')) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const response = await workflowApi.listEventEvidence(projectKey, event.event_id);
        const items = Array.isArray(response) ? response : [];
        if (!cancelled) setEvidence(items);
        if (items.some((item) => item.kind === 'video')) window.clearInterval(timer);
      } catch (error) { console.error('Refresh Event evidence error:', error); }
    }, 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [expanded, evidence, event.event_id, projectKey]);
  return (
    <>
      <TableRow hover>
        <TableCell sx={{ width: 40 }}>
          <IconButton size="small" onClick={toggleExpanded} aria-label="Show Event details">
            {expanded ? <KeyboardArrowUpIcon fontSize="small" /> : <KeyboardArrowDownIcon fontSize="small" />}
          </IconButton>
        </TableCell>
        <TableCell sx={{ fontSize: '0.8rem' }}>{event.event_type}</TableCell>
        <TableCell sx={{ fontSize: '0.8rem' }}>{formatDateTime(event.occurred_at)}</TableCell>
        <TableCell sx={{ fontSize: '0.8rem' }}>{camera}</TableCell>
        <TableCell sx={{ fontSize: '0.8rem' }}>{event.edge_name || event.edge_key || event.edge_id}</TableCell>
        <TableCell sx={{ fontSize: '0.8rem' }}>{event.source?.tool_key || '—'}</TableCell>
        <TableCell sx={{ fontSize: '0.8rem' }}>v{event.schema_version}</TableCell>
        <TableCell>
          <Chip
            label={event.persistence_mode}
            size="small"
            color={PERSISTENCE_COLORS[event.persistence_mode] || 'default'}
            sx={{ height: 20, fontSize: '0.65rem', fontWeight: 700 }}
          />
        </TableCell>
      </TableRow>
      <TableRow>
          <TableCell colSpan={8} sx={{ py: 0, borderBottom: expanded ? undefined : 'none' }}>
            <Collapse in={expanded} timeout="auto" unmountOnExit>
              <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', pt: 1.5, px: 2 }}>
                {evidenceLoading && <Typography variant="caption" color="text.secondary">Loading evidence...</Typography>}
                {!evidenceLoading && evidence.length === 0 && <Typography variant="caption" color="text.secondary">Evidence is processing or was not requested.</Typography>}
                {evidence.filter((item) => item.kind !== 'video' && item.url).map((item) => (
                  <Box key={item.id} sx={{ width: { xs: '100%', sm: 260 } }}>
                    <Typography variant="caption" sx={{ textTransform: 'capitalize' }}>{item.kind.replace('_', ' ')}</Typography>
                    <Box component="img" src={item.url} alt={item.kind} loading="lazy" sx={{ display: 'block', width: '100%', maxHeight: 200, objectFit: 'contain', bgcolor: 'black', borderRadius: 1 }} />
                  </Box>
                ))}
                {evidence.filter((item) => item.kind === 'video' && item.url).map((item) => (
                  <Box key={item.id} sx={{ width: { xs: '100%', md: 540 } }}>
                    <Typography variant="caption">Event clip</Typography>
                    <Box component="video" src={item.url} controls preload="metadata" sx={{ display: 'block', width: '100%', maxHeight: 320, bgcolor: 'black', borderRadius: 1 }} />
                  </Box>
                ))}
              </Box>
              {hasPayload && (
              <Box
                component="pre"
                sx={{
                  m: 0,
                  py: 1.5,
                  px: 2,
                  fontSize: '0.75rem',
                  fontFamily: 'monospace',
                  whiteSpace: 'pre-wrap',
                  wordBreak: 'break-all',
                  bgcolor: 'action.hover',
                  borderRadius: 1,
                }}
              >
                {JSON.stringify(event.payload, null, 2)}
              </Box>
              )}
            </Collapse>
          </TableCell>
      </TableRow>
    </>
  );
};

const EventHistoryTab: React.FC<EventHistoryTabProps> = ({ projectKey, visible, initialFilter }) => {
  const { showAlert, dialog: alertDialogEl } = useAlertDialog();

  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);

  const [catalog, setCatalog] = useState<EventCatalogEntry[]>([]);
  const [eventType, setEventType] = useState('');
  const [cameraKey, setCameraKey] = useState('');
  const [edgeKey, setEdgeKey] = useState('');
  const [edges, setEdges] = useState<Array<{ edge_key: string; name: string }>>([]);
  const [cameraKeys, setCameraKeys] = useState<string[]>([]);

  const fetchEvents = async (nextPage: number, nextRowsPerPage: number, nextEventType: string, nextCameraKey: string, nextEdgeKey: string) => {
    try {
      setLoading(true);
      const result = await workflowApi.listEvents(projectKey, {
        eventType: nextEventType || undefined,
        cameraKey: nextCameraKey || undefined,
        edgeKey: nextEdgeKey || undefined,
        limit: nextRowsPerPage,
        offset: nextPage * nextRowsPerPage,
      });
      setEvents(Array.isArray(result?.data) ? result.data : []);
      setTotal(Number.isFinite(result?.total) ? result.total : 0);
    } catch (error: any) {
      console.error('Fetch events error:', error);
      await showAlert(error?.message || 'Failed to load Events.');
    } finally {
      setLoading(false);
    }
  };

  const fetchCatalog = async () => {
    try {
      const entries = await workflowApi.getEventCatalog(projectKey);
      setCatalog(Array.isArray(entries) ? entries : []);
    } catch (error: any) {
      console.error('Fetch event catalog error:', error);
    }
  };

  const fetchEdgesAndCameras = async () => {
    try {
      const result = await workflowApi.listEdges(projectKey);
      const edgeRows = Array.isArray(result) ? result : [];
      setEdges(edgeRows.map(({ edge_key, name }) => ({ edge_key, name })));
      const keys = edgeRows.flatMap((edge) => edge.cameras || []).map((camera) => camera.camera_key);
      setCameraKeys(Array.from(new Set(keys)).sort());
    } catch (error) { console.error('Fetch Edges and cameras error:', error); }
  };

  useEffect(() => {
    if (visible === false) return;
    setPage(0);
    const initialEventType = initialFilter?.eventType || '';
    const initialCameraKey = initialFilter?.cameraKey || '';
    const initialEdgeKey = initialFilter?.edgeKey || '';
    setEventType(initialEventType);
    setCameraKey(initialCameraKey);
    setEdgeKey(initialEdgeKey);
    fetchCatalog();
    fetchEdgesAndCameras();
    fetchEvents(0, rowsPerPage, initialEventType, initialCameraKey, initialEdgeKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey, visible, initialFilter?.requestId]);

  const handleChangePage = (_e: unknown, newPage: number) => {
    setPage(newPage);
    fetchEvents(newPage, rowsPerPage, eventType, cameraKey, edgeKey);
  };

  const handleChangeRowsPerPage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = parseInt(e.target.value, 10);
    setRowsPerPage(next);
    setPage(0);
    fetchEvents(0, next, eventType, cameraKey, edgeKey);
  };

  const handleChangeEventType = (value: string) => {
    setEventType(value);
    setPage(0);
    fetchEvents(0, rowsPerPage, value, cameraKey, edgeKey);
  };

  const handleChangeCamera = (value: string) => {
    setCameraKey(value); setPage(0);
    fetchEvents(0, rowsPerPage, eventType, value, edgeKey);
  };

  const handleChangeEdge = (value: string) => {
    setEdgeKey(value); setPage(0);
    fetchEvents(0, rowsPerPage, eventType, cameraKey, value);
  };

  return (
    <Box>
      <Box display="flex" alignItems="center" justifyContent="space-between" mb={2} flexWrap="wrap" gap={1.5}>
        <FormControl size="small" sx={{ minWidth: 220 }}>
          <InputLabel id="event-type-filter-label">Event type</InputLabel>
          <Select
            labelId="event-type-filter-label"
            label="Event type"
            value={eventType}
            onChange={(e) => handleChangeEventType(e.target.value)}
          >
            <MenuItem value="">All event types</MenuItem>
            {catalog.map((entry) => (
              <MenuItem key={`${entry.event_type}:${entry.schema_version}`} value={entry.event_type}>
                {entry.event_type} (v{entry.schema_version}) · {entry.count}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ minWidth: 180 }}>
          <InputLabel id="event-camera-filter-label">Camera</InputLabel>
          <Select labelId="event-camera-filter-label" label="Camera" value={cameraKey} onChange={(e) => handleChangeCamera(e.target.value)}>
            <MenuItem value="">All cameras</MenuItem>
            {cameraKeys.map((key) => <MenuItem key={key} value={key}>{key}</MenuItem>)}
          </Select>
        </FormControl>
        <FormControl size="small" sx={{ minWidth: 200 }}>
          <InputLabel id="event-edge-filter-label">Edge</InputLabel>
          <Select labelId="event-edge-filter-label" label="Edge" value={edgeKey} onChange={(e) => handleChangeEdge(e.target.value)}>
            <MenuItem value="">All Edges</MenuItem>
            {edges.map((edge) => <MenuItem key={edge.edge_key} value={edge.edge_key}>{edge.name || edge.edge_key}</MenuItem>)}
          </Select>
        </FormControl>
      </Box>

      {loading ? (
        <CenteredSpinner size={28} />
      ) : events.length === 0 ? (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: '50vh',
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
            <HistoryIcon sx={{ fontSize: 32, color: 'text.secondary' }} />
          </Box>
          <Typography color="text.secondary" sx={{ fontSize: '0.85rem' }}>
            {eventType ? 'No Events of this type yet.' : 'No Workflow Events recorded for this project yet.'}
          </Typography>
        </Box>
      ) : (
        <TableContainer
          component={Paper}
          elevation={0}
          sx={{ borderRadius: 2, border: '1px solid', borderColor: 'divider' }}
        >
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700, fontSize: '0.75rem', color: 'text.secondary' } }}>
                <TableCell sx={{ width: 40 }} />
                <TableCell>Event type</TableCell>
                <TableCell>Occurred at</TableCell>
                <TableCell>Camera</TableCell>
                <TableCell>Edge name</TableCell>
                <TableCell>Source</TableCell>
                <TableCell>Schema</TableCell>
                <TableCell>Persistence</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {events.map((event) => (
                <EventRow key={event.event_id} event={event} projectKey={projectKey} />
              ))}
            </TableBody>
          </Table>
          <TablePagination
            component="div"
            count={total}
            page={page}
            onPageChange={handleChangePage}
            rowsPerPage={rowsPerPage}
            onRowsPerPageChange={handleChangeRowsPerPage}
            rowsPerPageOptions={[25, 50, 100]}
          />
        </TableContainer>
      )}
      {alertDialogEl}
    </Box>
  );
};

export default EventHistoryTab;
