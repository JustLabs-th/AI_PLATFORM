'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Paper, Step, StepLabel, Stepper, TextField, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import SaveIcon from '@mui/icons-material/Save';
import type { Node } from '@xyflow/react';
import { getToolDefinition } from '@/components/workflow/tools';
import { workflowApi, type WorkflowEdge } from '@/lib/workflowApi';
import type { FlowData, ToolManifest } from '@/components/workflow/types';

// Fixed node keys for this prototype's single Camera -> Model -> Event
// pipeline. Quick Setup is the only Workflow editor now — these three keys
// match exactly what this session's own live production test (project
// "traffic-stop", workflow "work-test-1") used, so a workflow authored
// here publishes and deploys through the identical, already-verified path.
export const QUICK_SETUP_NODE_KEYS = {
  camera: 'camera-1',
  model: 'model-1',
  event: 'event-output-1',
} as const;

const GENERATE_CODE_STEP_KEY = 'generate-code';

const STEPS = [
  { key: QUICK_SETUP_NODE_KEYS.camera, toolType: 'camera', title: 'Camera', description: 'Pick the Edge and camera this pipeline reads frames from.' },
  { key: QUICK_SETUP_NODE_KEYS.model, toolType: 'model', title: 'Model', description: 'The trained model used to detect objects in each frame.' },
  { key: QUICK_SETUP_NODE_KEYS.event, toolType: 'event', title: 'Event Output', description: 'What gets recorded whenever this pipeline runs.' },
  { key: GENERATE_CODE_STEP_KEY, toolType: null, title: 'Generate Code', description: 'Optionally describe one extra condition, then check the generated Python code in the Notebook panel.' },
] as const;

interface Props {
  projectKey: string;
  tools: ToolManifest[];
  nodes: Node<FlowData>[];
  onAddNode: (tool: ToolManifest) => void;
  onUpdateNodeConfig: (nodeKey: string, config: Record<string, any>) => void;
  extraLogic: string;
  onExtraLogicChange: (value: string) => void;
  onGenerateCode: () => void;
  generatingCode: boolean;
  notebookPanel: React.ReactNode;
  onSaveDraft: () => void;
  saving: boolean;
  dirty: boolean;
}

export default function QuickSetupForm({
  projectKey, tools, nodes, onAddNode, onUpdateNodeConfig, extraLogic, onExtraLogicChange,
  onGenerateCode, generatingCode, notebookPanel, onSaveDraft, saving, dirty,
}: Props) {
  const [activeStep, setActiveStep] = useState(0);

  const cameraNode = nodes.find((node) => node.data.nodeKey === QUICK_SETUP_NODE_KEYS.camera);
  const modelNode = nodes.find((node) => node.data.nodeKey === QUICK_SETUP_NODE_KEYS.model);
  const eventNode = nodes.find((node) => node.data.nodeKey === QUICK_SETUP_NODE_KEYS.event);
  const stepNodes = [cameraNode, modelNode, eventNode];

  // Auto-create the three fixed nodes the first time Quick Setup is opened
  // on a workflow that doesn't have them yet — one effect per node so each
  // only fires once it's actually missing, not on every tools/nodes change.
  useEffect(() => {
    if (!tools.length || cameraNode) return;
    const tool = tools.find((item) => item.type === 'camera');
    if (tool) onAddNode(tool);
  }, [tools, cameraNode, onAddNode]);
  useEffect(() => {
    if (!tools.length || modelNode) return;
    const tool = tools.find((item) => item.type === 'model');
    if (tool) onAddNode(tool);
  }, [tools, modelNode, onAddNode]);
  useEffect(() => {
    if (!tools.length || eventNode) return;
    const tool = tools.find((item) => item.type === 'event');
    if (tool) onAddNode(tool);
  }, [tools, eventNode, onAddNode]);

  // Edge/camera loading for the Camera step — mirrors the same pattern the
  // canvas's old node-property dialog used to use, kept local here since
  // Quick Setup has no "selected canvas node" to hang that state off of.
  const [edgesList, setEdgesList] = useState<WorkflowEdge[]>([]);
  const [edgeDetail, setEdgeDetail] = useState<WorkflowEdge | null>(null);
  const [edgeLoading, setEdgeLoading] = useState(false);

  useEffect(() => {
    workflowApi.listEdges(projectKey).then(setEdgesList).catch(() => setEdgesList([]));
  }, [projectKey]);

  const cameraConfig = (cameraNode?.data.config || {}) as Record<string, any>;
  useEffect(() => {
    const edgeId = String(cameraConfig.edge_id || '');
    if (cameraConfig.connection_mode !== 'edge_camera' || !edgeId) {
      setEdgeDetail(null);
      return;
    }
    const edge = edgesList.find((item) => item.id === edgeId);
    if (!edge) return;
    setEdgeLoading(true);
    workflowApi.getEdge(projectKey, edge.edge_key)
      .then(setEdgeDetail)
      .catch(() => setEdgeDetail(null))
      .finally(() => setEdgeLoading(false));
  }, [cameraConfig.connection_mode, cameraConfig.edge_id, edgesList, projectKey]);

  const activeStepDef = STEPS[activeStep];
  const isGenerateStep = activeStepDef.key === GENERATE_CODE_STEP_KEY;
  const activeNode = stepNodes[activeStep];
  const activeTool = tools.find((item) => item.type === activeStepDef.toolType);
  const activeToolDef = isGenerateStep ? null : getToolDefinition(activeStepDef.toolType);

  const activeValidation = useMemo(() => {
    if (isGenerateStep) return { valid: true, errors: {} as Record<string, string> };
    if (!activeNode) return { valid: false, errors: {} as Record<string, string> };
    return activeToolDef!.validate(activeNode.data.config || {}, activeTool?.config_schema);
  }, [isGenerateStep, activeNode, activeToolDef, activeTool]);

  const goNext = () => setActiveStep((step) => Math.min(step + 1, STEPS.length - 1));
  const goBack = () => setActiveStep((step) => Math.max(step - 1, 0));

  return (
    <Box sx={{ p: 2, maxWidth: 640, mx: 'auto' }}>
      <Alert severity="info" sx={{ mb: 2 }}>
        Quick Setup walks through the Camera → Model → Event pipeline step by step, then generates
        the connecting Python code for you — see the notebook panel.
      </Alert>

      <Stepper activeStep={activeStep} sx={{ mb: 3 }}>
        {STEPS.map((step, index) => (
          <Step key={step.key} completed={index < activeStep || (index === activeStep && activeValidation.valid)}>
            <StepLabel
              onClick={() => setActiveStep(index)}
              sx={{ cursor: 'pointer' }}
            >
              {step.title}
            </StepLabel>
          </Step>
        ))}
      </Stepper>

      <Paper variant="outlined" sx={{ p: 2 }}>
        <Typography fontWeight={800}>{activeStepDef.title}</Typography>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
          {activeStepDef.description}
        </Typography>

        {isGenerateStep ? (
          <Box>
            <TextField
              fullWidth
              multiline
              minRows={2}
              maxRows={2}
              autoFocus
              label="Extra logic (optional)"
              placeholder="e.g. only alert if more than 3 people are detected"
              helperText="Describe one extra condition, like a minimum count before alerting. Only simple threshold rules are supported today."
              value={extraLogic}
              onChange={(event) => onExtraLogicChange(event.target.value.slice(0, 200))}
            />
            <Button
              variant="contained"
              startIcon={generatingCode ? <CircularProgress size={16} color="inherit" /> : <AutoAwesomeIcon />}
              disabled={generatingCode}
              onClick={onGenerateCode}
              sx={{ mt: 1.5 }}
            >
              {generatingCode ? 'Generating…' : 'Generate Code'}
            </Button>
            <Alert severity="info" sx={{ mt: 2, mb: 2 }}>
              Click Generate Code whenever you want the Python below to be (re)written for you — it
              never regenerates on its own, so any manual edits you make are safe until you click
              again.
            </Alert>
            {notebookPanel}
          </Box>
        ) : !activeNode || !activeToolDef ? (
          <Alert severity="info">Setting up…</Alert>
        ) : (
          <activeToolDef.PropertyEditor
            tool={activeTool || ({ type: activeStepDef.toolType, name: activeStepDef.title } as ToolManifest)}
            nodeKey={activeStepDef.key}
            config={activeNode.data.config || {}}
            onChange={(newConfig) => onUpdateNodeConfig(activeStepDef.key, newConfig)}
            errors={activeValidation.errors}
            projectKey={projectKey}
            edges={edgesList}
            edgeDetail={edgeDetail}
            isLoadingEdge={edgeLoading}
            workflowNodes={nodes}
            workflowEdges={[]}
          />
        )}
      </Paper>

      <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 2 }}>
        <Button startIcon={<ArrowBackIcon />} disabled={activeStep === 0} onClick={goBack}>
          Back
        </Button>
        {isGenerateStep ? (
          <Button
            variant="contained"
            startIcon={<SaveIcon />}
            disabled={saving || !dirty}
            onClick={onSaveDraft}
          >
            Save Draft
          </Button>
        ) : (
          <Button
            variant="contained"
            endIcon={<ArrowForwardIcon />}
            disabled={!activeValidation.valid}
            onClick={goNext}
          >
            Next
          </Button>
        )}
      </Box>
    </Box>
  );
}
