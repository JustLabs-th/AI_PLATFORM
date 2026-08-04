'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, LinearProgress, Stack, Typography } from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { subscribeToDeploymentStatus, type DeploymentStatusEvent } from '@/lib/deploymentStatusStream';

// Three fixed milestones the live status maps onto. Real backend statuses
// are more granular (pending/deploying/building_runtime/downloading/
// installing/starting/deployed/running) — DEPLOYING_STATUSES groups all the
// "in progress" ones under one visual step.
// (e.g. "installing package 3/7: opencv-python-headless") shown underneath.
const DEPLOYING_STATUSES = new Set([
  'deploying', 'building_runtime', 'downloading', 'installing', 'starting',
]);
const READY_STATUSES = new Set(['deployed', 'running']);

function eventProgress(event: DeploymentStatusEvent): number {
  return event.type === 'failed' ? 0 : event.progress || 0;
}

export default function DeploymentStatusView({
  deploymentId,
  onClose,
}: {
  deploymentId: string;
  // Optional: the dialog's one-shot flow always shows a Close button; the
  // persistent Deploy Status tab has no "close" action, just re-selection.
  onClose?: () => void;
}) {
  const [status, setStatus] = useState('pending');
  const [failed, setFailed] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [connected, setConnected] = useState(false);
  const [progress, setProgress] = useState(0);
  const [logs, setLogs] = useState<DeploymentStatusEvent[]>([]);
  const terminalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setStatus('pending');
    setFailed(false);
    setErrorMessage('');
    setConnected(false);
    setProgress(0);
    setLogs([]);
    const handleEvent = (event: DeploymentStatusEvent) => {
      setLogs((current) => {
        const key = `${event.timestamp || ''}|${event.type}|${event.status}|${event.type === 'failed' ? event.error : event.type === 'progress' ? event.message : ''}|${eventProgress(event)}`;
        const duplicate = current.some((item) =>
          `${item.timestamp || ''}|${item.type}|${item.status}|${item.type === 'failed' ? item.error : item.type === 'progress' ? item.message : ''}|${eventProgress(item)}` === key,
        );
        return duplicate ? current : [...current, event].slice(-500);
      });
      if (event.type === 'failed') {
        setFailed(true);
        setErrorMessage(event.error);
        return;
      }
      setStatus(event.status);
      setProgress(event.progress || 0);
    };
    return subscribeToDeploymentStatus(deploymentId, handleEvent, setConnected);
  }, [deploymentId]);

  useEffect(() => {
    terminalRef.current?.scrollTo({ top: terminalRef.current.scrollHeight, behavior: 'smooth' });
  }, [logs]);

  const isDeploying = DEPLOYING_STATUSES.has(status);
  const isReady = READY_STATUSES.has(status);

  const stepIcon = (done: boolean, active: boolean) => {
    if (failed && active) return <ErrorOutlineIcon color="error" fontSize="small" />;
    if (done) return <CheckCircleIcon color="success" fontSize="small" />;
    if (active) return <CircularProgress size={16} thickness={6} />;
    return <RadioButtonUncheckedIcon color="disabled" fontSize="small" />;
  };

  const terminalLines = useMemo(() => logs.map((event, index) => {
    const text = event.type === 'failed'
      ? event.error || 'Deployment failed'
      : event.type === 'complete'
        ? `Deployment ${event.status}`
        : event.message || event.status;
    const time = event.timestamp
      ? new Date(event.timestamp).toLocaleTimeString([], { hour12: false })
      : '--:--:--';
    return { event, index, text, time };
  }), [logs]);

  return (
    <Stack gap={2}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" gap={2}>
        <Box>
          <Typography fontWeight={700}>Edge deployment</Typography>
          <Typography variant="caption" color="text.secondary">Live build and runtime output</Typography>
        </Box>
        <Chip size="small" variant="outlined" color={failed ? 'error' : isReady ? 'success' : connected ? 'info' : 'default'} label={failed ? 'failed' : isReady ? status : connected ? 'live' : 'reconnecting'} />
      </Stack>
      <LinearProgress variant="determinate" value={failed ? progress : isReady ? 100 : progress} color={failed ? 'error' : 'primary'} />
      <Stack gap={1.25}>
        <Stack direction="row" gap={1} alignItems="center">
          {stepIcon(isDeploying || isReady, status === 'pending')}
          <Typography fontSize={13}>Queued</Typography>
        </Stack>
        <Stack direction="row" gap={1} alignItems="center">
          {stepIcon(isReady, isDeploying)}
          <Typography fontSize={13}>Deploying</Typography>
        </Stack>
        <Stack direction="row" gap={1} alignItems="center">
          {stepIcon(isReady, false)}
          <Typography fontSize={13}>Ready</Typography>
        </Stack>
      </Stack>
      <Box
        ref={terminalRef}
        sx={{
          bgcolor: '#090c10', color: '#d7e0ea', border: '1px solid #26313d', borderRadius: 1.5,
          minHeight: 260, maxHeight: 480, overflow: 'auto', p: 1.5,
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', fontSize: 12,
        }}
      >
        {terminalLines.length === 0 ? (
          <Box component="span" sx={{ color: '#7d8996' }}>Waiting for Edge output...</Box>
        ) : terminalLines.map(({ event, index, text, time }) => (
          <Box key={`${time}-${index}`} sx={{ display: 'grid', gridTemplateColumns: '72px 14px minmax(0, 1fr)', gap: 1, py: 0.35 }}>
            <Box component="span" sx={{ color: '#6f7b87' }}>{time}</Box>
            <Box component="span" sx={{ color: event.type === 'failed' ? '#ff6b6b' : event.type === 'complete' ? '#5ee38f' : '#58a6ff' }}>
              {event.type === 'failed' ? 'x' : event.type === 'complete' ? '✓' : '›'}
            </Box>
            <Box component="span" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</Box>
          </Box>
        ))}
      </Box>
      {failed && (
        <Alert severity="error">{errorMessage || 'Deployment failed.'}</Alert>
      )}
      {isReady && !failed && (
        <Alert severity="success">Deployment is {status}.</Alert>
      )}
      {!connected && !failed && !isReady && (
        <Typography variant="caption" color="text.secondary">Connecting to live status…</Typography>
      )}
      {onClose && (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button variant="contained" onClick={onClose}>Close</Button>
        </Box>
      )}
    </Stack>
  );
}
