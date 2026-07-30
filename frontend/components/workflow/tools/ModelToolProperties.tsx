'use client';

import React, { useEffect, useState } from 'react';
import { Alert, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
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
        size="small"
        label="IoU Threshold"
        type="number"
        value={safeConfig.iou ?? 0.45}
        onChange={(e) => {
          const val = Math.max(0.01, Math.min(1.0, Number(e.target.value) || 0.45));
          setField('iou', val);
        }}
        inputProps={{ min: 0.01, max: 1.0, step: 0.05 }}
        helperText="NMS overlap threshold — lower values remove more duplicate/overlapping boxes"
      />

      <TextField
        size="small"
        label="Max Detections"
        type="number"
        value={safeConfig.max_det ?? 300}
        onChange={(e) => {
          const val = Math.max(1, Math.min(1000, Math.round(Number(e.target.value)) || 300));
          setField('max_det', val);
        }}
        inputProps={{ min: 1, max: 1000, step: 1 }}
        helperText="Maximum number of detections kept per frame"
      />

      <FormControlLabel
        control={
          <Switch
            checked={Boolean(safeConfig.track)}
            onChange={(e) => setField('track', e.target.checked)}
          />
        }
        label="Enable Object Tracking"
      />
      {Boolean(safeConfig.track) && (
        <>
          <Alert severity="info" sx={{ mt: -1 }}>
            Each detection gets a persistent <code>track_id</code> that follows the same object
            across frames on this node (ByteTrack), useful for counting or dwell-time logic.
          </Alert>

          <TextField
            size="small"
            label="Min Consecutive Frames"
            type="number"
            value={safeConfig.min_track_frames ?? 1}
            onChange={(e) => {
              const val = Math.max(1, Math.min(30, Math.round(Number(e.target.value)) || 1));
              setField('min_track_frames', val);
            }}
            inputProps={{ min: 1, max: 30, step: 1 }}
            helperText="A tracked object must appear this many frames in a row before it's reported — filters out single-frame flicker/false positives (1 = report immediately)"
          />

          <TextField
            size="small"
            label="Confidence Smoothing Window"
            type="number"
            value={safeConfig.confidence_smoothing_window ?? 1}
            onChange={(e) => {
              const val = Math.max(1, Math.min(10, Math.round(Number(e.target.value)) || 1));
              setField('confidence_smoothing_window', val);
            }}
            inputProps={{ min: 1, max: 10, step: 1 }}
            helperText="Reports the average confidence over the last N frames for each tracked object, instead of just the current frame (1 = no smoothing)"
          />
        </>
      )}
    </Stack>
  );
};
