'use client';

import React, { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import FormatAlignLeftIcon from '@mui/icons-material/FormatAlignLeft';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import { CodeEditor } from '@/components/CodeEditor';
import { formatPythonSource } from '@/components/workflow/pythonFormatting';
import type { useWorkflowNotebook } from '@/hooks/useWorkflowNotebook';
import type { ToolManifest } from '@/components/workflow/types';

interface Props {
  tools: ToolManifest[];
  notebook: ReturnType<typeof useWorkflowNotebook>;
  setDirty: (dirty: boolean) => void;
}

const DEFAULT_SOURCE = `"""Business logic for metadata produced by DeepStream.

Return a dict to create an Event Log, or return None to ignore the event.
Do not decode video or run the model here; DeepStream already did that work.
"""

def main(event):
    if event.class_name != "motortruck":
        return None
    if event.transition != "entered":
        return None

    return EventLog(
        payload=event.to_dict(),
        evidence=Evidence(
            snapshot=True,
            object_crop=True,
            video_before_sec=5,
            video_after_sec=5,
        ),
    )
`;

export default function GenerateCodeTab({ notebook, setDirty }: Props) {
  const { blocks, setBlocks } = notebook;
  const [guideOpen, setGuideOpen] = useState(false);
  const source = blocks[0]?.code || DEFAULT_SOURCE;
  const modelMetadata = React.useMemo(() => notebook.connectedToolNodes
    .filter((node) => node.data.toolType === 'model')
    .map((node) => ({
      toolKey: String(node.data.nodeKey || node.data.tool_key || node.id),
      task: String(node.data.config?.task || 'detect'),
    })), [notebook.connectedToolNodes]);
  const modelContract = modelMetadata.map(({ toolKey, task }) => task === 'pose'
    ? `event.models["${toolKey}"].people: list of { confidence, bbox, keypoints: [{ index, x, y, confidence }] }`
    : `event.models["${toolKey}"].objects: list of { track_id, class_id, class_name, confidence, bbox }`).join('\n');

  React.useEffect(() => {
    const legacySource = blocks.map((block) => block.code).join('\n\n');
    if (!legacySource || !/tools\.camera\.capture|tools\.model\.predict|while\s+True\s*:/.test(legacySource)) return;
    setBlocks((current) => [{
      ...(current[0] || { id: crypto.randomUUID() }),
      name: 'main.py',
      code: DEFAULT_SOURCE,
    }]);
    setDirty(true);
  }, [blocks, setBlocks, setDirty]);

  const aiPrompt = `Write production-safe Python business logic for an Edge Vision workflow.

RUNTIME CONTRACT
- DeepStream already performs camera decode, TensorRT inference, tracking and zone detection.
- Implement exactly: def main(event):
- event is EventMetadata with typed attribute access; never open a camera or run a model.
- Return None to ignore it.
- Return EventLog(payload={...}, evidence=Evidence(...)) to create one Event Log with optional evidence. Its event type comes from the published Event node and cannot be changed in Python.
- Do not use infinite loops, threads, subprocesses, network servers, eval or exec.
- Keep state bounded. Use event["track_id"] as the object identity when needed.
- The source must be a complete Python file and must not use Markdown fences.

EVENT FIELDS
event.camera_key: str, event.track_id: int, event.class_id: int,
event.class_name: str, event.confidence: float, event.bbox: list[float],
event.zone_id: str, event.zone_name: str, event.inside: bool,
event.transition: str, event.occurred_at: str

CORRELATED MODEL RESULTS
${modelContract || 'No Model nodes are currently configured.'}
- bbox and keypoint coordinates are normalized from 0.0 to 1.0.
- A pose result contains no more than 10 people per camera frame.
- Use bracket access for a tool key that is not a valid Python identifier.

USER REQUIREMENT
Create an Event Log every time a motortruck enters the configured zone.`;

  const updateSource = (code: string) => {
    setBlocks((current) => {
      const first = current[0] || { id: crypto.randomUUID(), name: 'main.py', code: '' };
      return [{ ...first, name: 'main.py', code }];
    });
    setDirty(true);
  };

  const copyText = async (value: string) => {
    await navigator.clipboard.writeText(value);
  };

  return (
    <Box sx={{ width: '100%', maxWidth: 1280, mx: 'auto' }}>
      <Stack direction={{ xs: 'column', md: 'row' }} gap={1.5} alignItems={{ md: 'center' }} mb={1.5}>
        <Box sx={{ flex: 1 }}>
          <Typography fontWeight={850}>Python Business Logic</Typography>
          <Typography variant="caption" color="text.secondary">
            One Python file receives metadata from DeepStream. Frames and model inference stay in the native pipeline.
          </Typography>
        </Box>
        <Stack direction="row" gap={1}>
          <Button
            startIcon={<FormatAlignLeftIcon />}
            variant="outlined"
            onClick={() => updateSource(formatPythonSource(source))}
          >
            Format Python
          </Button>
          <Button startIcon={<HelpOutlineIcon />} variant="outlined" onClick={() => setGuideOpen(true)}>
            AI coding guide
          </Button>
          <Button
            startIcon={<AutoAwesomeIcon />}
            variant="contained"
            onClick={() => updateSource(DEFAULT_SOURCE)}
          >
            Insert main template
          </Button>
        </Stack>
      </Stack>

      <Alert severity="info" sx={{ mb: 1.5 }}>
        Implement <code>main(event)</code>. Return an Event Log payload or <code>None</code>. The runtime calls it once for each DeepStream metadata event.
      </Alert>

      <Paper variant="outlined" sx={{ p: 1.5, mb: 1.5 }}>
        <Stack gap={1.25}>
          <TextField
            label="Describe the event logic"
            placeholder="Example: Create an NG Event Log when chemical is detected inside the configured ROI. Include snapshot and object crop evidence."
            value={notebook.quickSetupExtraLogic}
            onChange={(event) => notebook.setQuickSetupExtraLogic(event.target.value)}
            multiline
            minRows={3}
            inputProps={{ maxLength: 2000 }}
            helperText={`${notebook.quickSetupExtraLogic.length}/2000 · The generator only uses this Workflow's existing metadata and capabilities.`}
          />
          <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} alignItems={{ sm: 'center' }}>
            <Button
              variant="contained"
              startIcon={<AutoAwesomeIcon />}
              disabled={notebook.quickSetupGenerating || !notebook.quickSetupExtraLogic.trim()}
              onClick={notebook.generateQuickSetupCodeNow}
            >
              {notebook.quickSetupGenerating ? 'Generating…' : 'Generate Logic'}
            </Button>
            <Typography variant="caption" color="text.secondary">
              No packages are installed and generated code is validated before it reaches the editor.
            </Typography>
          </Stack>
          {notebook.quickSetupError && <Alert severity="error">{notebook.quickSetupError}</Alert>}
          {notebook.quickSetupExplanation && <Alert severity="success">{notebook.quickSetupExplanation}</Alert>}
        </Stack>
      </Paper>

      <Paper variant="outlined" sx={{ overflow: 'hidden', bgcolor: '#1a1b26' }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 1.5, py: 1, bgcolor: 'background.paper' }}>
          <Box>
            <Typography fontSize={11} fontWeight={850}>main.py</Typography>
            <Typography fontSize={9.5} color="text.secondary">Saved and published with this Workflow</Typography>
          </Box>
          <Button size="small" startIcon={<ContentCopyIcon />} onClick={() => void copyText(source)}>Copy</Button>
        </Stack>
        <CodeEditor
          modelMetadata={modelMetadata}
          value={source}
          minHeight={560}
          placeholder="def main(event):\n    return None"
          onChange={updateSource}
        />
      </Paper>

      <Dialog open={guideOpen} onClose={() => setGuideOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>Generate compatible Python with any AI</DialogTitle>
        <DialogContent dividers>
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            Review generated code before deployment. The validator will reject unsupported imports and an invalid main signature.
          </Alert>
          <Typography variant="body2" mb={1}>Copy this prompt into GPT, Claude or Gemini, then paste the returned Python into main.py.</Typography>
          <Paper variant="outlined" sx={{ bgcolor: '#1a1b26', color: '#c0caf5', p: 1.5, whiteSpace: 'pre-wrap', fontFamily: 'monospace', fontSize: 11, maxHeight: 430, overflow: 'auto' }}>
            {aiPrompt}
          </Paper>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setGuideOpen(false)}>Close</Button>
          <Button variant="contained" startIcon={<ContentCopyIcon />} onClick={() => void copyText(aiPrompt)}>Copy prompt</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
