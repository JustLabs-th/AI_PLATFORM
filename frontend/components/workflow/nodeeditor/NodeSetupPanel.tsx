'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  IconButton,
  Menu,
  MenuItem,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import type { Node } from '@xyflow/react';
import { getToolDefinition, isCameraType } from '@/components/workflow/tools';
import { workflowApi, type WorkflowEdge } from '@/lib/workflowApi';
import type { FlowData, ToolManifest } from '@/components/workflow/types';

interface Props {
  projectKey: string;
  tools: ToolManifest[];
  nodes: Node<FlowData>[];
  onAddNode: (tool: ToolManifest) => void;
  onUpdateNodeConfig: (nodeKey: string, config: Record<string, any>) => void;
  onRemoveNode: (nodeKey: string) => void;
}

export default function NodeSetupPanel({
  projectKey, tools, nodes, onAddNode, onUpdateNodeConfig, onRemoveNode,
}: Props) {
  const toolSections = useMemo(
    () => nodes.filter((node) => node.data.kind === 'tool' && node.data.nodeKey),
    [nodes],
  );
  const hasType = (type: string) => toolSections.some((node) => node.data.toolType === type);

  // Seed the common Camera -> Model -> Event pipeline the first time this
  // workflow has none of these — pure convenience, not structural: once
  // created they're ordinary, removable/optional nodes like any other. Kept
  // as three separate effects so each only fires once its own type is
  // actually missing, not on every nodes/tools change.
  useEffect(() => {
    if (!tools.length || hasType('camera')) return;
    const tool = tools.find((item) => item.type === 'camera');
    if (tool) onAddNode(tool);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tools, toolSections, onAddNode]);
  useEffect(() => {
    if (!tools.length || hasType('model')) return;
    const tool = tools.find((item) => item.type === 'model');
    if (tool) onAddNode(tool);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tools, toolSections, onAddNode]);
  useEffect(() => {
    if (!tools.length || hasType('event')) return;
    const tool = tools.find((item) => item.type === 'event');
    if (tool) onAddNode(tool);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tools, toolSections, onAddNode]);

  // Edge/camera loading, shared across however many Camera-typed sections
  // exist — keyed by edge_id (not nodeKey) so two camera nodes pointed at
  // the same Edge share one fetch instead of duplicating it.
  const [edgesList, setEdgesList] = useState<WorkflowEdge[]>([]);
  const [edgeDetails, setEdgeDetails] = useState<Record<string, WorkflowEdge>>({});
  const [loadingEdgeIds, setLoadingEdgeIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    workflowApi.listEdges(projectKey).then(setEdgesList).catch(() => setEdgesList([]));
  }, [projectKey]);

  const neededEdgeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const node of toolSections) {
      if (!isCameraType(node.data.toolType)) continue;
      const config = (node.data.config || {}) as Record<string, any>;
      const edgeId = String(config.edge_id || '');
      if (config.connection_mode === 'edge_camera' && edgeId) ids.add(edgeId);
    }
    return ids;
  }, [toolSections]);

  useEffect(() => {
    const missing = [...neededEdgeIds].filter((id) => !edgeDetails[id] && !loadingEdgeIds.has(id));
    if (missing.length === 0) return;
    setLoadingEdgeIds((current) => new Set([...current, ...missing]));
    missing.forEach((edgeId) => {
      const edge = edgesList.find((item) => item.id === edgeId);
      if (!edge) {
        setLoadingEdgeIds((current) => {
          const next = new Set(current);
          next.delete(edgeId);
          return next;
        });
        return;
      }
      workflowApi.getEdge(projectKey, edge.edge_key)
        .then((detail) => setEdgeDetails((current) => ({ ...current, [edgeId]: detail })))
        .catch(() => {})
        .finally(() => setLoadingEdgeIds((current) => {
          const next = new Set(current);
          next.delete(edgeId);
          return next;
        }));
    });
  }, [neededEdgeIds, edgeDetails, loadingEdgeIds, edgesList, projectKey]);

  const [addMenuAnchor, setAddMenuAnchor] = useState<null | HTMLElement>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  return (
    <Box sx={{ p: 2 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2} gap={1}>
        <Typography variant="body2" color="text.secondary">
          Configure each node below. Nothing is required — leave any node unconfigured if this
          automation doesn&apos;t need it.
        </Typography>
        <Button
          size="small"
          variant="outlined"
          startIcon={<AddIcon />}
          onClick={(event) => setAddMenuAnchor(event.currentTarget)}
          sx={{ flexShrink: 0 }}
        >
          Add Node
        </Button>
        <Menu anchorEl={addMenuAnchor} open={Boolean(addMenuAnchor)} onClose={() => setAddMenuAnchor(null)}>
          {tools.map((tool) => (
            <MenuItem
              key={tool.type}
              onClick={() => {
                onAddNode(tool);
                setAddMenuAnchor(null);
              }}
            >
              {tool.display_name || tool.name || tool.type}
            </MenuItem>
          ))}
        </Menu>
      </Stack>

      {toolSections.length === 0 ? (
        <Alert severity="info">No nodes yet — click Add Node to get started.</Alert>
      ) : (
        <Stack gap={1.25}>
          {toolSections.map((node) => {
            const nodeKey = String(node.data.nodeKey);
            const toolDef = getToolDefinition(node.data.toolType || '');
            const tool = tools.find((item) => item.type === node.data.toolType);
            const config = (node.data.config || {}) as Record<string, any>;
            const touched = Object.keys(config).length > 0;
            const validation = toolDef.validate(config, tool?.config_schema);
            const camera = isCameraType(node.data.toolType);
            const edgeId = String(config.edge_id || '');
            const edgeDetail = camera && edgeId ? edgeDetails[edgeId] || null : null;
            const isLoadingEdge = camera && edgeId ? loadingEdgeIds.has(edgeId) : false;

            return (
              <Accordion
                key={nodeKey}
                variant="outlined"
                disableGutters
                expanded={expandedKey === nodeKey}
                onChange={() => setExpandedKey((current) => (current === nodeKey ? null : nodeKey))}
                sx={{ position: 'relative' }}
              >
                <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ pr: 6 }}>
                  <Stack direction="row" alignItems="center" gap={1} flex={1} minWidth={0}>
                    {touched && validation.valid && (
                      <CheckCircleIcon color="success" fontSize="small" />
                    )}
                    <Typography fontWeight={750} noWrap>{String(node.data.label)}</Typography>
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      fontFamily="monospace"
                      noWrap
                    >
                      {nodeKey}
                    </Typography>
                    <Box flex={1} />
                  </Stack>
                </AccordionSummary>
                <Tooltip title="Remove node">
                  <IconButton
                    size="small"
                    aria-label={`Remove ${String(node.data.label)}`}
                    onClick={() => onRemoveNode(nodeKey)}
                    sx={{ position: 'absolute', right: 36, top: 8, zIndex: 1 }}
                  >
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                {expandedKey === nodeKey && (
                  <AccordionDetails>
                    <toolDef.PropertyEditor
                      tool={tool || ({ type: node.data.toolType, name: String(node.data.label) } as ToolManifest)}
                      nodeKey={nodeKey}
                      config={config}
                      onChange={(newConfig) => onUpdateNodeConfig(nodeKey, newConfig)}
                      errors={touched ? validation.errors : {}}
                      projectKey={projectKey}
                      edges={camera ? edgesList : undefined}
                      edgeDetail={camera ? edgeDetail : undefined}
                      isLoadingEdge={camera ? isLoadingEdge : undefined}
                      workflowNodes={nodes}
                      workflowEdges={[]}
                    />
                  </AccordionDetails>
                )}
              </Accordion>
            );
          })}
        </Stack>
      )}
    </Box>
  );
}
