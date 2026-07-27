'use client';

import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import RocketLaunchOutlinedIcon from '@mui/icons-material/RocketLaunchOutlined';
import type { Node } from '@xyflow/react';
import type { WorkflowEdge, WorkflowVersion } from '@/lib/workflowApi';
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
}: Props) {
  return (
    <Dialog open={open} onClose={() => !busy && onClose()} maxWidth="sm" fullWidth PaperProps={{ sx: { borderRadius: 2, backgroundImage: 'none' } }}>
      <DialogTitle component="div">
        <Typography fontWeight={850}>Deploy Workflow</Typography>
        <Typography variant="caption" color="text.secondary">
          One deployment runs on exactly one Edge. The same workflow can be deployed to multiple Edges.
        </Typography>
      </DialogTitle>
      <DialogContent dividers>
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
      </DialogContent>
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
    </Dialog>
  );
}
