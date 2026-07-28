'use client';

import React from 'react';
import { Alert, Stack, TextField } from '@mui/material';
import { ToolPropertyEditorProps } from './types';
import { SecretBindingInput } from './SecretBindingInput';

export const DatabaseToolProperties: React.FC<ToolPropertyEditorProps> = ({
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
        Query and record inspection results into PostgreSQL or SQL databases.
      </Alert>

      <SecretBindingInput
        label="Database Connection String"
        value={safeConfig.connection_string || ''}
        onChange={(val) => setField('connection_string', val)}
        error={safeErrors.connection_string}
        placeholder="postgresql://user:${DB_PASSWORD}@db.local:5432/production"
        helperText="URI connection string with secret password binding"
        required
      />

      <TextField
        size="small"
        label="Connection Pool Size"
        type="number"
        value={safeConfig.pool_size ?? 5}
        onChange={(e) => setField('pool_size', Math.max(1, Number(e.target.value) || 5))}
        inputProps={{ min: 1, max: 50 }}
        helperText="Maximum concurrent database connections"
      />
    </Stack>
  );
};
