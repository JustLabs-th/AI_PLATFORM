'use client';

import React, { useMemo } from 'react';
import { Alert, MenuItem, Stack, TextField } from '@mui/material';
import { ToolPropertyEditorProps } from './types';

export const EventToolProperties: React.FC<ToolPropertyEditorProps> = ({
  config,
  onChange,
  errors,
}) => {
  const safeConfig = config || {};
  const schemaText = useMemo(
    () => safeConfig.output_schema_text
      || JSON.stringify(safeConfig.output_schema || { type: 'object', properties: {} }, null, 2),
    [safeConfig.output_schema, safeConfig.output_schema_text],
  );

  const setField = (field: string, value: any) => onChange({ ...safeConfig, [field]: value });

  return (
    <Stack gap={2} sx={{ pt: 0.5 }}>
      <Alert severity="info">
        Event Output is the governed boundary for analytics and user dashboards. Payload retention follows the selected mode.
      </Alert>
      <TextField
        size="small"
        label="Event Type"
        value={safeConfig.event_type || ''}
        onChange={(event) => setField('event_type', event.target.value)}
        error={Boolean(errors.event_type)}
        helperText={errors.event_type || 'Example: safety.person_detected'}
        required
      />
      <TextField
        size="small"
        label="Schema Version"
        type="number"
        value={safeConfig.schema_version ?? 1}
        onChange={(event) => setField('schema_version', Number(event.target.value))}
        error={Boolean(errors.schema_version)}
        helperText={errors.schema_version || 'Increase when the payload contract changes incompatibly.'}
        inputProps={{ min: 1, step: 1 }}
      />
      <TextField
        select
        size="small"
        label="Persistence"
        value={safeConfig.persistence_mode || 'full_payload'}
        onChange={(event) => setField('persistence_mode', event.target.value)}
        error={Boolean(errors.persistence_mode)}
        helperText={errors.persistence_mode || (safeConfig.persistence_mode === 'none'
          ? 'The platform delivers the event but does not retain its payload.'
          : 'The typed payload is retained for history, reports, and dashboards.')}
      >
        <MenuItem value="none">Do not retain payload</MenuItem>
        <MenuItem value="full_payload">Retain full payload</MenuItem>
      </TextField>
      {safeConfig.persistence_mode !== 'none' && (
        <TextField
          size="small"
          label="Retention (days)"
          type="number"
          value={safeConfig.retention_days ?? 30}
          onChange={(event) => setField('retention_days', Number(event.target.value))}
          error={Boolean(errors.retention_days)}
          helperText={errors.retention_days || '1–3650 days'}
          inputProps={{ min: 1, max: 3650, step: 1 }}
        />
      )}
      <TextField
        size="small"
        label="Payload JSON Schema"
        multiline
        minRows={8}
        value={schemaText}
        onChange={(event) => {
          try {
            const parsed = JSON.parse(event.target.value);
            const next: Record<string, any> = { ...safeConfig, output_schema: parsed };
            delete next.output_schema_text;
            onChange(next);
          } catch {
            onChange({ ...safeConfig, output_schema_text: event.target.value });
          }
        }}
        error={Boolean(errors.output_schema)}
        helperText={errors.output_schema || 'Schema root must be a JSON object with type: object.'}
        sx={{ '& textarea': { fontFamily: 'monospace', fontSize: 13 } }}
      />
    </Stack>
  );
};
