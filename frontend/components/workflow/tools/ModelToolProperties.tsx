'use client';

import React, { useEffect, useState } from 'react';
import { Alert, FormControlLabel, MenuItem, Stack, Switch, TextField } from '@mui/material';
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
  nodeKey,
  workflowNodes,
}) => {
  const safeConfig = config || {};
  const safeErrors = errors || {};

  const [projectModels, setProjectModels] = useState<ProjectModelVersion[]>([]);
  const stage = String(safeConfig.stage || 'primary');
  const task = String(safeConfig.task || 'detect');
  const compatibleModels = projectModels.filter((model) => (model.task_type || 'detect') === task);
  const selectedModel = safeConfig.model_key
    ? compatibleModels.find((model) => model.id === safeConfig.model_key)
    : compatibleModels.reduce<ProjectModelVersion | undefined>(
      (latest, model) => !latest || model.version_num > latest.version_num ? model : latest,
      undefined,
    );
  const modelClassNames = Array.isArray(selectedModel?.output_metadata?.class_names)
    ? selectedModel.output_metadata.class_names.filter((name): name is string => typeof name === 'string' && Boolean(name.trim()))
    : [];
  const primaryModels = (workflowNodes || []).filter((node) => {
    const data = node?.data || {};
    const key = String(data.nodeKey || data.tool_key || node.id || '');
    return data.toolType === 'model' && key !== nodeKey && String(data.config?.stage || 'primary') === 'primary';
  });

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

  const patchConfig = (patch: Record<string, any>) => onChange({ ...safeConfig, ...patch });

  return (
    <Stack gap={2} sx={{ pt: 0.5 }}>
      <Alert severity="info">
        Primary detection runs continuously. Secondary pose reuses the same decoded frame and runs only during its trigger window.
      </Alert>

      <TextField
        select
        size="small"
        label="Pipeline Stage"
        value={stage}
        onChange={(event) => {
          const nextStage = event.target.value;
          patchConfig(nextStage === 'primary'
            ? { stage: 'primary', task: 'detect', track: Boolean(safeConfig.track), trigger_model: undefined, trigger_classes: undefined, operate_on: undefined, class_names: undefined }
            : { stage: 'secondary', task: safeConfig.task || 'pose', track: false, operate_on: 'full_frame' });
        }}
        helperText="A Workflow has exactly one primary model and up to three secondary models."
      >
        <MenuItem value="primary">Primary — continuous detection</MenuItem>
        <MenuItem value="secondary">Secondary — conditional inference</MenuItem>
      </TextField>

      {task === 'detect' && (
        <TextField
          size="small"
          label="Model Classes (read only)"
          value={modelClassNames.join(', ')}
          InputProps={{ readOnly: true }}
          error={Boolean(selectedModel && modelClassNames.length === 0)}
          helperText={selectedModel
            ? modelClassNames.length > 0
              ? `${modelClassNames.length} classes loaded from model version ${selectedModel.version_num}.`
              : 'This model has no class metadata and cannot be deployed.'
            : 'Select a model to load its immutable class names.'}
        />
      )}

      <TextField
        select
        size="small"
        label="Model Task"
        value={task}
        disabled={stage === 'primary'}
        onChange={(event) => {
          const nextTask = event.target.value;
          patchConfig({ task: nextTask, model_key: '', track: false, class_names: undefined,
            operate_on: nextTask === 'pose' ? 'full_frame' : safeConfig.operate_on });
        }}
        helperText={stage === 'primary' ? 'The primary model must be object detection.' : 'The selected artifact must have the same task.'}
      >
        <MenuItem value="detect">Object Detection</MenuItem>
        <MenuItem value="pose">Pose Estimation</MenuItem>
      </TextField>

      <TextField
        select
        size="small"
        label="Model"
        value={safeConfig.model_key || LATEST_MODEL_VALUE}
        onChange={(e) => patchConfig({ model_key: e.target.value, class_names: undefined })}
        error={Boolean(safeErrors.model_key)}
        helperText={
          compatibleModels.length === 0
            ? `This project has no ${task} model versions yet.`
            : 'Pick a specific version to pin it, or leave on Latest to always run this project\'s newest trained model.'
        }
      >
        <MenuItem value={LATEST_MODEL_VALUE}>Latest {task} version (auto-updates)</MenuItem>
        {compatibleModels.map((model) => (
          <MenuItem key={model.id} value={model.id}>
            {model.name || `Version ${model.version_num}`}
            {model.is_pretrained ? ' · Pretrained' : ''}
          </MenuItem>
        ))}
      </TextField>

      {stage === 'secondary' && (
        <>
          <TextField
            select
            size="small"
            label="Triggered By Model"
            value={safeConfig.trigger_model || ''}
            onChange={(event) => setField('trigger_model', event.target.value)}
            error={Boolean(safeErrors.trigger_model)}
            helperText={safeErrors.trigger_model || 'Secondary inference activates when this primary model detects a trigger class.'}
          >
            <MenuItem value="" disabled>Select primary model</MenuItem>
            {primaryModels.map((node) => {
              const key = String(node.data.nodeKey || node.data.tool_key || node.id);
              return <MenuItem key={key} value={key}>{String(node.data.label || key)} ({key})</MenuItem>;
            })}
          </TextField>
          <TextField
            size="small"
            label="Trigger Classes"
            value={Array.isArray(safeConfig.trigger_classes) ? safeConfig.trigger_classes.join(', ') : ''}
            onChange={(event) => setField('trigger_classes', event.target.value.split(',').map((value) => value.trim()).filter(Boolean))}
            error={Boolean(safeErrors.trigger_classes)}
            helperText={safeErrors.trigger_classes || 'Comma-separated primary class names, for example stacked_pallet.'}
          />
          <TextField
            size="small"
            type="number"
            label="Activation Window (ms)"
            value={safeConfig.activation_ms ?? 5000}
            onChange={(event) => setField('activation_ms', Math.max(250, Math.min(60000, Math.round(Number(event.target.value)) || 5000)))}
            inputProps={{ min: 250, max: 60000, step: 250 }}
            helperText="The window extends whenever the primary trigger is seen again."
          />
        </>
      )}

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
        value={safeConfig.max_det ?? (task === 'pose' ? 10 : 300)}
        onChange={(e) => {
          const limit = task === 'pose' ? 10 : 1000;
          const val = Math.max(1, Math.min(limit, Math.round(Number(e.target.value)) || limit));
          setField('max_det', val);
        }}
        inputProps={{ min: 1, max: task === 'pose' ? 10 : 1000, step: 1 }}
        helperText={task === 'pose' ? 'Maximum people kept per frame (platform limit: 10).' : 'Maximum detections kept per frame.'}
      />

      <FormControlLabel
        control={
          <Switch
            checked={Boolean(safeConfig.track)}
            disabled={task === 'pose'}
            onChange={(e) => setField('track', e.target.checked)}
          />
        }
        label="Enable Object Tracking"
      />
      {stage === 'primary' && Boolean(safeConfig.track) && (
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
