'use client';

import React, { useEffect, useState } from 'react';
import { Alert, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { ToolPropertyEditorProps } from './types';
import { workflowApi, type ProjectModelVersion } from '@/lib/workflowApi';

// Empty model_key means "use this project's latest trained model version" —
// resolved fresh by ai-service on every Edge download request (see
// edgeGetDeploymentModel/modelKeyForNode in workflow_handler.go), not baked
// into the published definition. A non-empty value is a pinned
// model_version_id UUID, resolved once and never silently swapped out from
// under the author.
const LATEST_MODEL_VALUE = '';

export const ModelToolProperties: React.FC<ToolPropertyEditorProps> = ({
  config,
  onChange,
  errors,
  projectKey,
}) => {
  const safeConfig = config || {};
  const safeErrors = errors || {};

  const [projectModels, setProjectModels] = useState<ProjectModelVersion[]>([]);

  useEffect(() => {
    let cancelled = false;
    void workflowApi.listModelVersions(projectKey)
      .then((rows) => { if (!cancelled) setProjectModels(rows); })
      .catch(() => { /* best-effort — the model list is informational here */ });
    return () => { cancelled = true; };
  }, [projectKey]);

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
        select
        size="small"
        label="Model"
        value={safeConfig.model_key || LATEST_MODEL_VALUE}
        onChange={(e) => setField('model_key', e.target.value)}
        error={Boolean(safeErrors.model_key)}
        helperText={
          projectModels.length === 0
            ? 'This project has no trained model versions yet.'
            : 'Pick a specific version to pin it, or leave on Latest to always run this project\'s newest trained model.'
        }
      >
        <MenuItem value={LATEST_MODEL_VALUE}>Latest trained version (auto-updates)</MenuItem>
        {projectModels.map((model) => (
          <MenuItem key={model.id} value={model.id}>
            {model.name || `Version ${model.version_num}`}
            {model.is_pretrained ? ' · Pretrained' : ''}
          </MenuItem>
        ))}
      </TextField>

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
