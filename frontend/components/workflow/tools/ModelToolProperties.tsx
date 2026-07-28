'use client';

import React from 'react';
import { Alert, MenuItem, Stack, TextField } from '@mui/material';
import { ToolPropertyEditorProps } from './types';

export const ModelToolProperties: React.FC<ToolPropertyEditorProps> = ({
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
        Execute object detection, classification, or segmentation models on input frames.
      </Alert>

      <TextField
        size="small"
        label="Model ID / Version Key"
        value={safeConfig.model_key || ''}
        onChange={(e) => setField('model_key', e.target.value)}
        error={Boolean(safeErrors.model_key)}
        placeholder="yolov8n-defect-v1"
        helperText="Published model version identifier"
      />

      <TextField
        size="small"
        label="Confidence Threshold"
        type="number"
        value={safeConfig.confidence ?? 0.5}
        onChange={(e) => {
          const val = Math.max(0.01, Math.min(1.0, Number(e.target.value) || 0.5));
          setField('confidence', val);
        }}
        inputProps={{ min: 0.01, max: 1.0, step: 0.05 }}
        helperText="Minimum confidence score to include detections (0.1 to 0.95)"
      />

      <TextField
        select
        size="small"
        label="Execution Device"
        value={safeConfig.device || 'auto'}
        onChange={(e) => setField('device', e.target.value)}
        helperText="Target acceleration hardware on Edge"
      >
        <MenuItem value="auto">Auto (Prefer CUDA GPU, fallback to CPU)</MenuItem>
        <MenuItem value="cuda:0">CUDA GPU 0</MenuItem>
        <MenuItem value="cpu">CPU Only</MenuItem>
      </TextField>
    </Stack>
  );
};
