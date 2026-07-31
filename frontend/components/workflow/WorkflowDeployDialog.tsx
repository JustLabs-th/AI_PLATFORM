'use client';

import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import RadioButtonUncheckedIcon from '@mui/icons-material/RadioButtonUnchecked';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import RocketLaunchOutlinedIcon from '@mui/icons-material/RocketLaunchOutlined';
import type { Node } from '@xyflow/react';
import type { WorkflowEdge, WorkflowVersion } from '@/lib/workflowApi';
import { subscribeToDeploymentStatus, type DeploymentStatusEvent } from '@/lib/deploymentStatusStream';
import type { FlowData } from './types';

interface Props {
  open: boolean;
  busy: boolean;
  versions: WorkflowVersion[];
  edges: WorkflowEdge[];
  versionId: string;
  edgeId: string;
  edgeDetail: WorkflowEdge | null;
  cameraNodes: Node<FlowData>[];
  cameraBindings: Record<string, string>;
  onClose: () => void;
  onVersionChange: (versionId: string) => void;
  onEdgeChange: (edgeId: string) => void;
  onCameraBindingChange: (nodeKey: string, cameraKey: string) => void;
  onDeploy: () => void;
  // Set once createDeployment succeeds — switches the dialog from the form
  // to a live status view fed by the deployment status WebSocket.
  deployedDeploymentId: string | null;
}

// Three fixed milestones the live status maps onto. Real backend statuses
// are more granular (pending/deploying/building_runtime/downloading/
// installing/starting/deployed/running) — DEPLOYING_STATUSES groups all the
// "in progress" ones under one visual step, with the live message text
// (e.g. "installing package 3/7: opencv-python-headless") shown underneath.
const DEPLOYING_STATUSES = new Set([
  'deploying', 'building_runtime', 'downloading', 'installing', 'starting',
]);
const READY_STATUSES = new Set(['deployed', 'running']);

function DeploymentStatusView({ deploymentId, onClose }: { deploymentId: string; onClose: () => void }) {
  const [status, setStatus] = useState('pending');
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [connected, setConnected] = useState(false);

  useEffect(() => {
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
      <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button variant="contained" onClick={onClose}>Close</Button>
      </Box>
    </Stack>
  );
}

export default function WorkflowDeployDialog({
  open,
  busy,
  versions,
  edges,
  versionId,
  edgeId,
  edgeDetail,
  cameraNodes,
  cameraBindings,
  onClose,
  onVersionChange,
  onEdgeChange,
  onCameraBindingChange,
  onDeploy,
  deployedDeploymentId,
}: Props) {
  return (
    <Dialog open={open} onClose={() => !busy && onClose()} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 2, backgroundImage: 'none' } }}>
      <DialogTitle component="div">
        <Typography fontWeight={850}>Deploy Workflow</Typography>
        <Typography variant="caption" color="text.secondary">
          {deployedDeploymentId
            ? 'Live deployment status.'
            : 'One deployment runs on exactly one Edge. The same workflow can be deployed to multiple Edges.'}
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
        {deployedDeploymentId ? (
          <DeploymentStatusView deploymentId={deployedDeploymentId} onClose={onClose} />
        ) : (
          <Stack gap={2}>
            {versions.length === 0 && !busy ? (
              <Alert severity="warning">Publish this workflow before deploying it.</Alert>
            ) : (
              <>
                <TextField select label="Workflow version" value={versionId} onChange={(event) => onVersionChange(event.target.value)} required>
                  {versions.map((version) => (
                    <MenuItem key={version.id} value={version.id}>
                      Version {version.version_num}{version.runtime_hash ? ' · Runtime ready' : ''}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField
                  select
                  label="Edge device"
                  value={edgeId}
                  onChange={(event) => onEdgeChange(event.target.value)}
                  required
                  helperText="This Edge will run the Python workflow process."
                >
                  {edges.map((edge) => (
                    <MenuItem key={edge.id} value={edge.id}>{edge.name} · {edge.status || 'unknown'}</MenuItem>
                  ))}
                </TextField>
                {edgeId && cameraNodes.length > 0 && (
                  <Box>
                    <Typography fontSize={12} fontWeight={850} mb={1}>CAMERA BINDINGS</Typography>
                    <Typography variant="caption" color="text.secondary" display="block" mb={1.25}>
                      Map logical Camera nodes to cameras available on the selected Edge.
                    </Typography>
                    <Stack gap={1.25}>
                      {cameraNodes.map((node) => {
                        const nodeKey = node.data.nodeKey || node.id;
                        const cameras = (edgeDetail?.cameras || []).filter((camera) => camera.enabled);
                        return (
                          <TextField
                            key={node.id}
                            select
                            label={`${String(node.data.label)} (${nodeKey})`}
                            value={cameraBindings[nodeKey] || ''}
                            onChange={(event) => onCameraBindingChange(nodeKey, event.target.value)}
                            required
                            helperText={cameras.length === 0 ? 'No enabled cameras are registered on this Edge.' : undefined}
                          >
                            {cameras.map((camera) => (
                              <MenuItem key={camera.id} value={camera.camera_key}>
                                {camera.camera_key} · {camera.status || 'unknown'}
                              </MenuItem>
                            ))}
                          </TextField>
                        );
                      })}
                    </Stack>
                  </Box>
                )}
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      {!deployedDeploymentId && (
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button color="inherit" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            variant="contained"
            startIcon={<RocketLaunchOutlinedIcon />}
            disabled={busy || !versionId || !edgeId || versions.length === 0}
            onClick={onDeploy}
          >
            Deploy to Edge
          </Button>
        </DialogActions>
      )}
    </Dialog>
  );
}
