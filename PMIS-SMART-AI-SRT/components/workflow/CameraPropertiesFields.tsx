'use client';

import { Alert, MenuItem, Stack, TextField } from '@mui/material';
import type { WorkflowEdge } from '@/lib/workflowApi';
import type { JsonMap } from './types';

interface Props {
  nodeKey: string;
  values: JsonMap;
  errors: Record<string, string>;
  edges: WorkflowEdge[];
  edgeDetail: WorkflowEdge | null;
  loading: boolean;
  onValuesChange: (updater: (current: JsonMap) => JsonMap) => void;
  onErrorsChange: (updater: (current: Record<string, string>) => Record<string, string>) => void;
}

export default function CameraPropertiesFields({
  nodeKey,
  values,
  errors,
  edges,
  edgeDetail,
  loading,
  onValuesChange,
  onErrorsChange,
}: Props) {
  return (
    <Stack gap={2} sx={{ pt: 0.5 }}>
      <Alert severity="info">
        Select an Edge and one of the cameras reported by its latest heartbeat.
      </Alert>
      <TextField
        select
        label="Connection mode"
        value={values.connection_mode || 'edge_camera'}
        onChange={(event) => {
          onValuesChange((current) => ({ ...current, connection_mode: event.target.value }));
          onErrorsChange(() => ({}));
        }}
      >
        <MenuItem value="edge_camera">Edge Camera</MenuItem>
        <MenuItem value="direct_rtsp">Direct RTSP</MenuItem>
      </TextField>

      {values.connection_mode === 'direct_rtsp' ? (
        <>
          <TextField
            label="RTSP URL"
            required
            placeholder="rtsp://camera-host:554/stream"
            value={values.rtsp_url || ''}
            onChange={(event) => {
              onValuesChange((current) => ({ ...current, rtsp_url: event.target.value }));
              onErrorsChange((current) => ({ ...current, rtsp_url: '' }));
            }}
            error={Boolean(errors.rtsp_url)}
            helperText={errors.rtsp_url || 'Use this only when the runtime can reach the camera network directly. Do not include passwords in the URL.'}
          />
          <Alert severity="warning">
            Camera credentials must be supplied through secret bindings.
          </Alert>
        </>
      ) : (
        <>
          <TextField
            select
            label="Edge device"
            required
            value={values.edge_id || ''}
            onChange={(event) => {
              onValuesChange((current) => ({ ...current, edge_id: event.target.value, camera_key: '' }));
              onErrorsChange((current) => ({ ...current, edge_id: '', camera_key: '' }));
            }}
            error={Boolean(errors.edge_id)}
            helperText={errors.edge_id || 'Select the Edge connected to the camera network.'}
            disabled={loading && edges.length === 0}
          >
            {edges.map((edge) => (
              <MenuItem key={edge.id} value={edge.id}>{edge.name} · {edge.status || 'unknown'}</MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Camera"
            required
            value={values.camera_key || ''}
            onChange={(event) => {
              onValuesChange((current) => ({ ...current, camera_key: event.target.value }));
              onErrorsChange((current) => ({ ...current, camera_key: '' }));
            }}
            error={Boolean(errors.camera_key)}
            helperText={errors.camera_key || (!values.edge_id
              ? 'Select an Edge first.'
              : !(edgeDetail?.cameras || []).length
                ? 'No cameras were returned by the latest Edge heartbeat.'
                : 'Camera list is reported by the selected Edge.')}
            disabled={!values.edge_id || loading}
          >
            {(edgeDetail?.cameras || []).filter((camera) => camera.enabled).map((camera) => (
              <MenuItem key={camera.id} value={camera.camera_key}>
                {camera.camera_key} · {camera.status || 'unknown'}
              </MenuItem>
            ))}
          </TextField>
          <TextField label="Logical binding" value={nodeKey} InputProps={{ readOnly: true }} helperText="Used by Python functions and deployment overrides." />
        </>
      )}

      <TextField select label="RTSP transport" value={values.transport || 'tcp'} onChange={(event) => onValuesChange((current) => ({ ...current, transport: event.target.value }))}>
        <MenuItem value="tcp">TCP — reliable</MenuItem>
        <MenuItem value="udp">UDP — lower latency</MenuItem>
      </TextField>
      <TextField
        label="Reconnect delay (seconds)"
        type="number"
        value={values.reconnect_delay_sec ?? 3}
        onChange={(event) => onValuesChange((current) => ({ ...current, reconnect_delay_sec: Math.max(0, Number(event.target.value) || 0) }))}
        inputProps={{ min: 0, max: 300 }}
      />
    </Stack>
  );
}
