'use client';

import React from 'react';
import { Alert, Stack, TextField } from '@mui/material';
import { ToolPropertyEditorProps } from './types';
import { SecretBindingInput } from './SecretBindingInput';

export const HttpToolProperties: React.FC<ToolPropertyEditorProps> = ({
  config,
  onChange,
  errors,
}) => {
  const safeConfig = config || {};
  const safeErrors = errors || {};

  const setField = (field: string, value: any) => {
    onChange({
      ...safeConfig,
      [field]: value,
    });
  };

  return (
    <Stack gap={2} sx={{ pt: 0.5 }}>
      <Alert severity="info">
        Configure external HTTP API endpoint and connection defaults.
      </Alert>

      <SecretBindingInput
        label="Base URL"
        value={safeConfig.base_url || ''}
        onChange={(val) => setField('base_url', val)}
        error={safeErrors.base_url}
        placeholder="https://api.factory-system.com/v1"
        helperText="Target server base address"
        required
      />

      <TextField
        size="small"
        label="Timeout (seconds)"
        type="number"
        value={safeConfig.timeout_seconds ?? 30}
        onChange={(e) => setField('timeout_seconds', Math.max(1, Number(e.target.value) || 30))}
        inputProps={{ min: 1, max: 300 }}
        error={Boolean(safeErrors.timeout_seconds)}
        helperText="Request timeout limit"
      />
      <TextField size="small" label="Health check path" value={safeConfig.health_check_path || ''}
        onChange={(e) => setField('health_check_path', e.target.value)} placeholder="/health"
        helperText="Optional background check performed by the Edge; leave empty to use passive request health only." />
      <TextField size="small" label="Health interval (seconds)" type="number"
        value={safeConfig.health_check_interval_sec ?? 30}
        onChange={(e) => setField('health_check_interval_sec', Math.max(5, Number(e.target.value) || 30))}
        inputProps={{ min: 5, max: 300 }} />

      <SecretBindingInput
        label="Authorization Header / Bearer Token"
        value={safeConfig.auth_header || ''}
        onChange={(val) => setField('auth_header', val)}
        placeholder="Bearer ${API_SECRET_TOKEN}"
        helperText="Use ${KEY} format for secret API tokens."
      />
    </Stack>
  );
};
