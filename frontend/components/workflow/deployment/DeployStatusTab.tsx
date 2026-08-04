'use client';

import { useEffect, useState } from 'react';
import { Alert, Box, Chip, List, ListItemButton, ListItemText, Paper, Stack, Typography } from '@mui/material';
import { workflowApi, type WorkflowDeployment, type WorkflowEdge, type WorkflowVersion } from '@/lib/workflowApi';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import DeploymentStatusView from './DeploymentStatusView';

interface Props {
  projectKey: string;
  workflowKey: string;
  visible: boolean;
}

// Deployments in one of these statuses are still converging — used to pick
// which one to auto-select (most recent still-in-flux one, else just the
// most recent overall). Mirrors DeploymentStatusView's own DEPLOYING_STATUSES.
const ACTIVE_STATUSES = new Set([
  'pending', 'deploying', 'building_runtime', 'downloading', 'installing', 'starting',
]);

function relativeTime(iso?: string): string {
  if (!iso) return '';
  const diffMs = Date.now() - new Date(iso).getTime();
  const diffMin = Math.round(diffMs / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.round(diffHr / 24)}d ago`;
}

const STATUS_COLOR: Record<string, 'default' | 'success' | 'error' | 'warning' | 'info'> = {
  running: 'success',
  deployed: 'success',
  failed: 'error',
  stopped: 'default',
};

export default function DeployStatusTab({ projectKey, workflowKey, visible }: Props) {
  const [loading, setLoading] = useState(false);
  const [deployments, setDeployments] = useState<WorkflowDeployment[]>([]);
  const [versions, setVersions] = useState<WorkflowVersion[]>([]);
  const [edges, setEdges] = useState<WorkflowEdge[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(false);
    const refresh = () => {
      void Promise.all([
        workflowApi.listVersions(projectKey, workflowKey),
        workflowApi.listDeployments(projectKey),
        workflowApi.listEdges(projectKey),
      ]).then(([versionList, allDeployments, edgeList]) => {
        if (cancelled) return;
        const versionIds = new Set((versionList || []).map((item) => item.id));
        const scoped = (allDeployments || []).filter((item) => versionIds.has(item.workflow_version_id));
        const sorted = [...scoped].sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
        setVersions(versionList || []);
        setDeployments(sorted);
        setEdges(edgeList || []);
        setLoadError(false);
        setSelectedId((current) => {
          const currentDeployment = sorted.find((item) => item.id === current);
          const newestActive = sorted.find((item) => ACTIVE_STATUSES.has(item.status));
          if (newestActive && (!currentDeployment ||
            (newestActive.id !== currentDeployment.id &&
              (newestActive.updated_at || '') > (currentDeployment.updated_at || '')))) {
            return newestActive.id;
          }
          if (currentDeployment) return currentDeployment.id;
          return (newestActive || sorted[0])?.id || null;
        });
      }).catch(() => {
        if (cancelled) return;
        setLoadError(true);
      }).finally(() => {
        if (!cancelled) setLoading(false);
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 5000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [visible, projectKey, workflowKey]);

  if (loading && deployments.length === 0) {
    return <CenteredSpinner />;
  }

  if (loadError) {
    return <Alert severity="error" sx={{ m: 2 }}>Failed to load deployments.</Alert>;
  }

  if (deployments.length === 0) {
    return (
      <Alert severity="info" sx={{ m: 2 }}>
        No deployments yet. Use the Deploy button above to send this Automation to an Edge.
      </Alert>
    );
  }

  return (
    <Stack direction={{ xs: 'column', md: 'row' }} gap={2} sx={{ p: 2 }}>
      <Paper variant="outlined" sx={{ width: { xs: '100%', md: 300 }, flexShrink: 0 }}>
        <List dense disablePadding>
          {deployments.map((deployment) => {
            const edge = edges.find((item) => item.id === deployment.edge_id);
            const version = versions.find((item) => item.id === deployment.workflow_version_id);
            return (
              <ListItemButton
                key={deployment.id}
                selected={selectedId === deployment.id}
                onClick={() => setSelectedId(deployment.id)}
              >
                <ListItemText
                  primary={
                    <Stack direction="row" alignItems="center" gap={1}>
                      <Typography fontSize={13} fontWeight={700} noWrap>
                        {edge?.name || edge?.edge_key || deployment.edge_id}
                      </Typography>
                      <Chip
                        size="small"
                        label={deployment.status}
                        color={STATUS_COLOR[deployment.status] || 'default'}
                        sx={{ height: 18, fontSize: 10 }}
                      />
                    </Stack>
                  }
                  secondary={
                    <Typography variant="caption" color="text.secondary">
                      {version ? `v${version.version_num}` : ''} · {relativeTime(deployment.updated_at)}
                    </Typography>
                  }
                />
              </ListItemButton>
            );
          })}
        </List>
      </Paper>
      <Box flex={1} minWidth={0}>
        {selectedId ? (
          <DeploymentStatusView deploymentId={selectedId} />
        ) : (
          <Alert severity="info">Select a deployment to view its status.</Alert>
        )}
      </Box>
    </Stack>
  );
}
