'use client';

import React, { useEffect, useState } from 'react';
import { useAlertDialog } from '@/components/AlertDialog';
import { workflowApi, WorkflowEvent, EventCatalogEntry } from '@/lib/workflowApi';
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

const EventRow: React.FC<{ event: WorkflowEvent }> = ({ event }) => {
  const [expanded, setExpanded] = useState(false);
  const hasPayload = event.payload !== undefined && event.payload !== null;
  return (
    <>
      <TableRow hover>
        <TableCell sx={{ width: 40 }}>
          {hasPayload && (
            <IconButton size="small" onClick={() => setExpanded((v) => !v)}>
              {expanded ? <KeyboardArrowUpIcon fontSize="small" /> : <KeyboardArrowDownIcon fontSize="small" />}
            </IconButton>
          )}
        </TableCell>
        <TableCell sx={{ fontSize: '0.8rem' }}>{event.event_type}</TableCell>
        <TableCell sx={{ fontSize: '0.8rem' }}>{formatDateTime(event.occurred_at)}</TableCell>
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
      {hasPayload && (
        <TableRow>
          <TableCell colSpan={6} sx={{ py: 0, borderBottom: expanded ? undefined : 'none' }}>
            <Collapse in={expanded} timeout="auto" unmountOnExit>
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
            </Collapse>
          </TableCell>
        </TableRow>
      )}
    </>
  );
};

const EventHistoryTab: React.FC<EventHistoryTabProps> = ({ projectKey, visible }) => {
  const { showAlert, dialog: alertDialogEl } = useAlertDialog();

  const [events, setEvents] = useState<WorkflowEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(25);

  const [catalog, setCatalog] = useState<EventCatalogEntry[]>([]);
  const [eventType, setEventType] = useState('');

  const fetchEvents = async (nextPage: number, nextRowsPerPage: number, nextEventType: string) => {
    try {
      setLoading(true);
      const result = await workflowApi.listEvents(projectKey, {
        eventType: nextEventType || undefined,
        limit: nextRowsPerPage,
        offset: nextPage * nextRowsPerPage,
      });
      setEvents(result.data);
      setTotal(result.total);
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
      setCatalog(entries);
    } catch (error: any) {
      console.error('Fetch event catalog error:', error);
    }
  };

  useEffect(() => {
    if (visible === false) return;
    setPage(0);
    setEventType('');
    fetchCatalog();
    fetchEvents(0, rowsPerPage, '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectKey, visible]);

  const handleChangePage = (_e: unknown, newPage: number) => {
    setPage(newPage);
    fetchEvents(newPage, rowsPerPage, eventType);
  };

  const handleChangeRowsPerPage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = parseInt(e.target.value, 10);
    setRowsPerPage(next);
    setPage(0);
    fetchEvents(0, next, eventType);
  };

  const handleChangeEventType = (value: string) => {
    setEventType(value);
    setPage(0);
    fetchEvents(0, rowsPerPage, value);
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
                <TableCell>Source</TableCell>
                <TableCell>Schema</TableCell>
                <TableCell>Persistence</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {events.map((event) => (
                <EventRow key={event.event_id} event={event} />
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
