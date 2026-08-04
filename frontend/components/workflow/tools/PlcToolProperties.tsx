'use client';

import React from 'react';
import { Alert, MenuItem, Stack, TextField } from '@mui/material';
import { ToolPropertyEditorProps } from './types';

export const PlcToolProperties: React.FC<ToolPropertyEditorProps> = ({ config, onChange, errors }) => {
  const cfg = config || {};
  const set = (key: string, value: unknown) => onChange({ ...cfg, [key]: value });
  return (
    <Stack gap={2} sx={{ pt: 0.5 }}>
      <Alert severity="info">
        Connect directly from the Edge to Mitsubishi MELSEC Q/L/iQ-R/iQ-F using MC Protocol 3E Binary over TCP.
      </Alert>
      <TextField select size="small" label="Protocol" value={cfg.protocol || 'mc_3e_binary'} onChange={(e) => set('protocol', e.target.value)}>
        <MenuItem value="mc_3e_binary">Mitsubishi MC Protocol 3E Binary</MenuItem>
      </TextField>
      <TextField size="small" label="PLC IP / Host" value={cfg.host || ''} onChange={(e) => set('host', e.target.value)} error={Boolean(errors?.host)} helperText={errors?.host || 'IP reachable from this Edge'} />
      <TextField size="small" type="number" label="TCP Port" value={cfg.port ?? 5000} onChange={(e) => set('port', Number(e.target.value))} inputProps={{ min: 1, max: 65535 }} />
      <TextField size="small" type="number" label="Timeout (ms)" value={cfg.timeout_ms ?? 1000} onChange={(e) => set('timeout_ms', Number(e.target.value))} inputProps={{ min: 100, max: 10000 }} />
      <TextField size="small" label="Allowed read ranges" value={cfg.allowed_read_ranges || ''} onChange={(e) => set('allowed_read_ranges', e.target.value)} placeholder="D0-D999,M0-M999,X0-XFF" helperText="Required. Comma-separated device ranges." />
      <TextField size="small" label="Allowed write ranges" value={cfg.allowed_write_ranges || ''} onChange={(e) => set('allowed_write_ranges', e.target.value)} placeholder="M100-M110,D200-D210" helperText="Empty disables all PLC writes (recommended until explicitly approved)." />
      <TextField size="small" label="Health check device" value={cfg.health_check_device || ''}
        onChange={(e) => set('health_check_device', e.target.value)} placeholder="D0"
        helperText="Optional device read in the background; it must be included in allowed read ranges." />
      <TextField size="small" type="number" label="Health interval (seconds)" value={cfg.health_check_interval_sec ?? 30}
        onChange={(e) => set('health_check_interval_sec', Math.max(5, Number(e.target.value) || 30))}
        inputProps={{ min: 5, max: 300 }} />
    </Stack>
  );
};
