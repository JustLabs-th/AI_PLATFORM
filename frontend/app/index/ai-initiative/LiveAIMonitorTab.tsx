'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Box, Chip, MenuItem, Paper, Stack, TextField, Typography } from '@mui/material';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import LiveAIMonitor from '@/components/workflow/deployment/LiveAIMonitor';
import {
  workflowApi,
  type WorkflowDeployment,
  type WorkflowEdge,
  type WorkflowRecord,
  type WorkflowVersion,
} from '@/lib/workflowApi';

interface MonitorDeployment extends WorkflowDeployment {
  workflow?: WorkflowRecord;
  version?: WorkflowVersion;
  edge?: WorkflowEdge;
}

const statusColor = (status: string): 'success' | 'error' | 'warning' | 'default' => {
  if (status === 'running' || status === 'deployed') return 'success';
  if (status === 'failed') return 'error';
  if (status === 'pending' || status === 'deploying') return 'warning';
  return 'default';
};

export default function LiveAIMonitorTab({ projectKey, visible }: { projectKey: string; visible: boolean }) {
  const [rows, setRows] = useState<MonitorDeployment[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [workflows, deployments, edgeSummaries] = await Promise.all([
        workflowApi.listWorkflows(projectKey),
        workflowApi.listDeployments(projectKey),
        workflowApi.listEdges(projectKey),
      ]);
      const [versionGroups, edges] = await Promise.all([
        Promise.all(workflows.map((workflow) => workflowApi.listVersions(projectKey, workflow.workflow_key))),
        Promise.all(edgeSummaries.map(async (edge) => {
          try { return await workflowApi.getEdge(projectKey, edge.edge_key); } catch { return edge; }
        })),
      ]);
      const workflowById = new Map(workflows.map((workflow) => [workflow.id, workflow]));
      const versions = versionGroups.flat();
      const versionById = new Map(versions.map((version) => [version.id, version]));
      const edgeById = new Map(edges.map((edge) => [edge.id, edge]));
      const nextRows = deployments
        .map((deployment) => {
          const version = versionById.get(deployment.workflow_version_id);
          return {
            ...deployment,
            version,
            workflow: version?.workflow_id ? workflowById.get(version.workflow_id) : undefined,
            edge: edgeById.get(deployment.edge_id),
          };
        })
        .sort((a, b) => (b.updated_at || b.created_at || '').localeCompare(a.updated_at || a.created_at || ''));
      setRows(nextRows);
      setSelectedId((current) => {
        if (nextRows.some((row) => row.id === current)) return current;
        return nextRows.find((row) => row.status === 'running')?.id || nextRows[0]?.id || '';
      });
      setError('');
    } catch (reason) {
      console.error('Refresh Live AI Monitor error:', reason);
      setError(reason instanceof Error ? reason.message : 'Failed to load Live AI Monitor.');
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    if (!visible) return;
    setLoading(true);
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10000);
    return () => window.clearInterval(timer);
  }, [visible, refresh]);

  const selected = useMemo(() => rows.find((row) => row.id === selectedId), [rows, selectedId]);

  if (loading && rows.length === 0) return <CenteredSpinner />;

  return (
    <Stack gap={2}>
      {error && <Alert severity="error">{error}</Alert>}
      {rows.length === 0 ? (
        <Alert severity="info">No deployments yet. Deploy an Automation to an Edge before starting Live AI Monitor.</Alert>
      ) : (
        <>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} gap={2} alignItems={{ md: 'center' }}>
              <Box flex={1}>
                <Typography fontWeight={800}>Monitor source</Typography>
                <Typography variant="body2" color="text.secondary">
                  Select the deployed Automation and Edge whose DeepStream results you want to inspect.
                </Typography>
              </Box>
              <TextField
                select
                size="small"
                label="Deployment"
                value={selectedId}
                onChange={(event) => setSelectedId(event.target.value)}
                sx={{ width: { xs: '100%', md: 460 } }}
              >
                {rows.map((row) => (
                  <MenuItem key={row.id} value={row.id}>
                    <Stack direction="row" gap={1} alignItems="center" width="100%">
                      <Typography variant="body2" noWrap flex={1}>
                        {row.workflow?.name || 'Automation'} v{row.version?.version_num || '?'} · {row.edge?.name || row.edge?.edge_key || 'Edge'}
                      </Typography>
                      <Chip size="small" label={row.status} color={statusColor(row.status)} sx={{ height: 20, fontSize: 10 }} />
                    </Stack>
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
          </Paper>
          {selected && (
            <LiveAIMonitor
              key={selected.id}
              projectKey={projectKey}
              deployment={selected}
              version={selected.version}
              edge={selected.edge}
            />
          )}
        </>
      )}
    </Stack>
  );
}
