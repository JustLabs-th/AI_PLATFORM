'use client';

import { Box, Paper, Stack, Typography } from '@mui/material';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Braces, Camera, FileText, Globe, ScrollText, Wrench } from 'lucide-react';
import { isCameraType } from './definition';
import type { FlowData } from './types';

export const toolIcon = (type = '') => {
  const key = type.toLowerCase();
  if (key.includes('camera')) return <Camera size={17} />;
  if (key.includes('http')) return <Globe size={17} />;
  if (key.includes('log')) return <ScrollText size={17} />;
  if (key.includes('file')) return <FileText size={17} />;
  return <Wrench size={17} />;
};

function MainNode({ data, selected }: NodeProps<import('@xyflow/react').Node<FlowData>>) {
  return (
    <Paper
      elevation={selected ? 8 : 2}
      sx={{
        width: 240,
        overflow: 'hidden',
        border: '2px solid',
        borderColor: selected ? 'primary.main' : '#7c3aed',
        position: 'relative',
      }}
    >
      <Handle
        type="target"
        position={Position.Left}
        id="input"
        style={{ width: 10, height: 10, backgroundColor: '#7c3aed' }}
      />
      <Box sx={{ px: 1.5, py: 1, bgcolor: '#7c3aed', color: '#fff', display: 'flex', gap: 1, alignItems: 'center' }}>
        <Braces size={18} />
        <Typography fontWeight={800} fontSize={13}>{String(data.label)}</Typography>
      </Box>
      <Box sx={{ p: 1.25, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Typography fontSize={11} color="text.secondary">
          Python code blocks process data from connected tools and send output results.
        </Typography>
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ pt: 0.5, borderTop: '1px dashed', borderColor: 'divider' }}>
          <Typography fontSize={9.5} color="text.secondary" fontWeight={700}>← Input</Typography>
          <Typography fontSize={9.5} color="success.main" fontWeight={800}>Output →</Typography>
        </Stack>
      </Box>
      <Handle
        type="source"
        position={Position.Right}
        id="output"
        style={{ width: 12, height: 12, backgroundColor: '#10b981', border: '2px solid #fff' }}
      />
    </Paper>
  );
}

function ToolNode({ data, selected }: NodeProps<import('@xyflow/react').Node<FlowData>>) {
  const cameraMode = isCameraType(data.toolType)
    ? String(data.config?.connection_mode || 'edge_camera')
    : '';
  return (
    <Paper elevation={selected ? 6 : 1} sx={{ width: 180, border: '1px solid', borderColor: selected ? 'primary.main' : 'divider', overflow: 'hidden', position: 'relative' }}>
      <Handle type="target" position={Position.Left} />
      <Box sx={{ px: 1.25, py: 1, display: 'flex', gap: 1, alignItems: 'center' }}>
        {toolIcon(data.toolType)}
        <Box minWidth={0}>
          <Typography fontWeight={750} fontSize={12} noWrap>{String(data.label)}</Typography>
          <Stack direction="row" gap={0.5} alignItems="center">
            <Typography color="text.secondary" fontSize={10} noWrap>
              {cameraMode ? (cameraMode === 'direct_rtsp' ? 'Direct RTSP' : 'Edge Camera') : data.toolType}
            </Typography>
            {data.configComplete === false && (
              <Box title="Configuration required" sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: 'warning.main' }} />
            )}
          </Stack>
        </Box>
      </Box>
      <Handle type="source" position={Position.Right} />
    </Paper>
  );
}

export const workflowNodeTypes = { main: MainNode, tool: ToolNode };
