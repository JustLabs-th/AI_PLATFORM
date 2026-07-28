'use client';

import React from 'react';
import { Alert, MenuItem, Stack, TextField } from '@mui/material';
import { ToolPropertyEditorProps } from './types';

export const PrimitiveToolsProperties: React.FC<ToolPropertyEditorProps> = ({
  tool,
  config,
  onChange,
}) => {
  const safeConfig = config || {};

  const setField = (field: string, value: any) => {
    onChange({
      ...safeConfig,
      [field]: value,
    });
  };

  const toolType = tool?.type || '';

  if (toolType === 'logs') {
    return (
      <Stack gap={2} sx={{ pt: 0.5 }}>
        <Alert severity="info">
          Structured system and debug logging with automatic secret redaction and deployment metadata.
        </Alert>
        <TextField
          select
          size="small"
          label="Default Log Level"
          value={safeConfig.level || 'info'}
          onChange={(e) => setField('level', e.target.value)}
        >
          <MenuItem value="debug">DEBUG — Detailed diagnostic information</MenuItem>
          <MenuItem value="info">INFO — Normal operational events</MenuItem>
          <MenuItem value="warning">WARNING — Attention required</MenuItem>
          <MenuItem value="error">ERROR — Runtime exception / fault</MenuItem>
        </TextField>
      </Stack>
    );
  }

  if (toolType === 'timer') {
    return (
      <Stack gap={2} sx={{ pt: 0.5 }}>
        <Alert severity="info">
          Control execution timing, intervals, delays, and timestamps.
        </Alert>
        <TextField
          select
          size="small"
          label="Timer Mode"
          value={safeConfig.mode || 'interval'}
          onChange={(e) => setField('mode', e.target.value)}
        >
          <MenuItem value="interval">Interval (Fixed loop frequency)</MenuItem>
          <MenuItem value="delay">Delay / Sleep</MenuItem>
          <MenuItem value="timestamp">Current Timestamp</MenuItem>
        </TextField>
        <TextField
          size="small"
          label="Default Sleep / Interval Duration (seconds)"
          type="number"
          value={safeConfig.default_seconds ?? 1.0}
          onChange={(e) => setField('default_seconds', Math.max(0.001, Number(e.target.value) || 1.0))}
          inputProps={{ min: 0.001, max: 86400, step: 0.1 }}
          helperText="Duration in seconds"
        />
      </Stack>
    );
  }

  if (toolType === 'variables') {
    return (
      <Stack gap={2} sx={{ pt: 0.5 }}>
        <Alert severity="info">
          Share in-memory state, counter values, or state machine variables across Python code blocks.
        </Alert>
        <TextField
          size="small"
          label="Variable Namespace / Scope"
          value={safeConfig.namespace || 'default'}
          onChange={(e) => setField('namespace', e.target.value)}
          helperText="Isolated variable store scope name"
        />
      </Stack>
    );
  }

  return null;
};
