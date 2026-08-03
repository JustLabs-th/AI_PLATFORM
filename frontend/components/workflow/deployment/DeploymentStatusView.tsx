'use client';

import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import { subscribeToDeploymentStatus, type DeploymentStatusEvent } from '@/lib/deploymentStatusStream';

// Three fixed milestones the live status maps onto. Real backend statuses
// are more granular (pending/deploying/building_runtime/downloading/
// installing/starting/deployed/running) — DEPLOYING_STATUSES groups all the
// "in progress" ones under one visual step, with the live message text
// (e.g. "installing package 3/7: opencv-python-headless") shown underneath.
const DEPLOYING_STATUSES = new Set([
  'deploying', 'building_runtime', 'downloading', 'installing', 'starting',
]);
const READY_STATUSES = new Set(['deployed', 'running']);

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
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    setStatus('pending');
    setMessage('');
    setFailed(false);
    setErrorMessage('');
    setConnected(false);
    const handleEvent = (event: DeploymentStatusEvent) => {
      if (event.type === 'failed') {
        setFailed(true);
        setErrorMessage(event.error);
        return;
      }
      setStatus(event.status);
      setMessage(event.type === 'progress' ? event.message : '');
    };
    return subscribeToDeploymentStatus(deploymentId, handleEvent, setConnected);
  }, [deploymentId]);

  const isDeploying = DEPLOYING_STATUSES.has(status);
  const isReady = READY_STATUSES.has(status);

  const stepIcon = (done: boolean, active: boolean) => {
    if (failed && active) return <ErrorOutlineIcon color="error" fontSize="small" />;
    if (done) return <CheckCircleIcon color="success" fontSize="small" />;
    if (active) return <CircularProgress size={16} thickness={6} />;
    return <RadioButtonUncheckedIcon color="disabled" fontSize="small" />;
  };

  return (
    <Stack gap={2}>
      <Stack gap={1.25}>
        <Stack direction="row" gap={1} alignItems="center">
          {stepIcon(isDeploying || isReady, status === 'pending')}
          <Typography fontSize={13}>Queued</Typography>
        </Stack>
        <Stack direction="row" gap={1} alignItems="center">
          {stepIcon(isReady, isDeploying)}
          <Box>
            <Typography fontSize={13}>Deploying</Typography>
            {isDeploying && message && (
              <Typography variant="caption" color="text.secondary" display="block">{message}</Typography>
            )}
          </Box>
        </Stack>
        <Stack direction="row" gap={1} alignItems="center">
          {stepIcon(isReady, false)}
          <Typography fontSize={13}>Ready</Typography>
        </Stack>
      </Stack>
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
