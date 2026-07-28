'use client';

import React from 'react';
import { Alert, Checkbox, FormControlLabel, Stack, TextField } from '@mui/material';
import { ToolPropertyEditorProps } from './types';
import { SecretBindingInput } from './SecretBindingInput';

export const GenericToolProperties: React.FC<ToolPropertyEditorProps> = ({
  tool,
  config,
  onChange,
  errors,
}) => {
  const safeConfig = config || {};
  const safeErrors = errors || {};
  const schema = tool?.config_schema || {};
  const properties = schema.properties || {};
  const requiredFields = new Set<string>(schema.required || []);

  const setField = (field: string, value: any) => {
    onChange({
      ...safeConfig,
      [field]: value,
    });
  };

  const propertyEntries = Object.entries(properties);

  if (propertyEntries.length === 0) {
    return (
      <Alert severity="info">
        This tool requires no static configuration. Python functions can be called directly.
      </Alert>
    );
  }

  return (
    <Stack gap={2} sx={{ pt: 0.5 }}>
      {propertyEntries.map(([key, propSchema]: [string, any]) => {
        const isRequired = requiredFields.has(key);
        const isSecretAllowed = Boolean(propSchema.secret_allowed);
        const propType = propSchema.type || 'string';
        const val = safeConfig[key] ?? propSchema.default ?? '';

        if (isSecretAllowed) {
          return (
            <SecretBindingInput
              key={key}
              label={propSchema.title || key}
              value={String(val)}
              onChange={(newVal) => setField(key, newVal)}
              error={safeErrors[key]}
              helperText={propSchema.description || `Field ${key}`}
              required={isRequired}
            />
          );
        }

        if (propType === 'boolean') {
          return (
            <FormControlLabel
              key={key}
              control={
                <Checkbox
                  checked={Boolean(val)}
                  onChange={(e) => setField(key, e.target.checked)}
                  color="primary"
                />
              }
              label={propSchema.title || key}
            />
          );
        }

        if (propType === 'integer' || propType === 'number') {
          return (
            <TextField
              key={key}
              size="small"
              type="number"
              label={propSchema.title || key}
              required={isRequired}
              value={val}
              onChange={(e) => setField(key, propType === 'integer' ? parseInt(e.target.value, 10) || 0 : parseFloat(e.target.value) || 0)}
              error={Boolean(safeErrors[key])}
              helperText={safeErrors[key] || propSchema.description}
              inputProps={{
                min: propSchema.minimum,
                max: propSchema.maximum,
              }}
            />
          );
        }

        return (
          <TextField
            key={key}
            size="small"
            label={propSchema.title || key}
            required={isRequired}
            value={String(val)}
            onChange={(e) => setField(key, e.target.value)}
            error={Boolean(safeErrors[key])}
            helperText={safeErrors[key] || propSchema.description}
          />
        );
      })}
    </Stack>
  );
};
