'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addEdge,
  Background,
  BaseEdge,
  Connection,
  Controls,
  Edge,
  EdgeLabelRenderer,
  EdgeProps,
  Handle,
  MiniMap,
  Node,
  NodeProps,
  NodeResizer,
  Position,
  ReactFlow,
  ReactFlowInstance,
  getBezierPath,
  getSmoothStepPath,
  getStraightPath,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  FormControlLabel,
  Menu,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import AccessPointIcon from '@mui/icons-material/Wifi';
import CameraIcon from '@mui/icons-material/Videocam';
import EdgeIcon from '@mui/icons-material/Memory';
import FitScreenIcon from '@mui/icons-material/FitScreen';
import FullscreenIcon from '@mui/icons-material/Fullscreen';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit';
import GatewayIcon from '@mui/icons-material/Router';
import LaunchIcon from '@mui/icons-material/Launch';
import HubIcon from '@mui/icons-material/DeviceHub';
import SaveIcon from '@mui/icons-material/Save';
import ServerIcon from '@mui/icons-material/Dns';
import SwitchIcon from '@mui/icons-material/AccountTree';
import UpsIcon from '@mui/icons-material/ElectricalServices';
import ZoneIcon from '@mui/icons-material/CropFree';
import { aiFetch } from '@/lib/aiAuth';
import ProtectedRoute from '@/components/ProtectedRoute';
import { ReactFlowThemeScope } from '@/components/ReactFlowThemeScope';
import { useRouter } from 'next/navigation';

type EditorMode = 'edit' | 'monitor';
type AssetType = 'server' | 'switch' | 'hub' | 'ups' | 'access_point' | 'gateway' | 'edge' | 'camera';
type DiagramNode = Node<Record<string, unknown>>;

interface FleetCamera {
  id: string;
  edge_id: string;
  camera_key: string;
  name?: string;
  enabled: boolean;
  status?: string;
}

interface FleetEdge {
  id: string;
  project_id: string;
  project_key: string;
  project_name: string;
  edge_key: string;
  name: string;
  status: string;
  platform?: string;
  cameras?: FleetCamera[];
}

interface SavedDiagram {
  nodes: DiagramNode[];
  edges: Edge[];
}

const STORAGE_KEY = 'tianyan-project-monitoring-big-picture-v1';
const LEGACY_STORAGE_KEY = 'pmis-project-monitoring-big-picture-v1';

const assetCatalog: Array<{ type: AssetType; label: string }> = [
  { type: 'server', label: 'Server' },
  { type: 'switch', label: 'Switch' },
  { type: 'hub', label: 'Hub' },
  { type: 'ups', label: 'UPS' },
  { type: 'access_point', label: 'Access Point' },
  { type: 'gateway', label: 'Gateway' },
  { type: 'edge', label: 'Edge' },
  { type: 'camera', label: 'Camera' },
];

const assetIcon = (type: AssetType) => {
  if (type === 'server') return <ServerIcon />;
  if (type === 'switch') return <SwitchIcon />;
  if (type === 'hub') return <HubIcon />;
  if (type === 'ups') return <UpsIcon />;
  if (type === 'access_point') return <AccessPointIcon />;
  if (type === 'gateway') return <GatewayIcon />;
  if (type === 'edge') return <EdgeIcon />;
  return <CameraIcon />;
};

const statusColor = (status?: unknown) => {
  const value = String(status || '').toLowerCase();
  if (['online', 'connected'].includes(value)) return '#22c55e';
  if (['degraded', 'warning'].includes(value)) return '#f59e0b';
  if (['offline', 'disabled', 'no_signal'].includes(value)) return '#ef4444';
  return '#64748b';
};

function AssetNode({ data, selected }: NodeProps<DiagramNode>) {
  const type = String(data.assetType || 'server') as AssetType;
  const color = statusColor(data.liveStatus);
  const isMappedResource = type === 'edge' || type === 'camera';
  return (
    <Paper
      elevation={selected ? 10 : 4}
      sx={{
        width: type === 'camera' ? 175 : 230,
        border: `2px solid ${selected ? '#38bdf8' : isMappedResource ? color : '#475569'}`,
        bgcolor: '#111827',
        overflow: 'hidden',
      }}
    >
      <Handle type="target" position={Position.Top} />
      <Stack direction="row" alignItems="center" gap={1.2} sx={{ p: 1.25 }}>
        <Box sx={{ color: isMappedResource ? color : '#c4b5fd', display: 'flex' }}>{assetIcon(type)}</Box>
        <Box minWidth={0} flex={1}>
          <Typography color="#f8fafc" fontWeight={850} fontSize={12} noWrap>{String(data.label || type)}</Typography>
          <Typography color={isMappedResource ? color : '#94a3b8'} fontSize={10} noWrap>
            {isMappedResource ? String(data.liveStatus || 'Not mapped') : type.replace('_', ' ').toUpperCase()}
          </Typography>
        </Box>
        {isMappedResource && <Box sx={{ width: 9, height: 9, borderRadius: '50%', bgcolor: color, boxShadow: `0 0 8px ${color}` }} />}
      </Stack>
      <Handle type="source" position={Position.Bottom} />
    </Paper>
  );
}

function ZoneNode({ data, selected }: NodeProps<DiagramNode>) {
  const zoneColor = String(data.zoneColor || '#0891b2');
  return (
    <Box
      sx={{
        width: '100%',
        height: '100%',
        border: `2px dashed ${selected ? '#38bdf8' : zoneColor}`,
        borderRadius: 2,
        bgcolor: `${zoneColor}18`,
      }}
    >
      <NodeResizer isVisible={selected && data.editorMode === 'edit'} minWidth={420} minHeight={280} color="#38bdf8" />
      <Stack direction="row" alignItems="center" gap={1} sx={{ px: 1.5, py: 1, color: zoneColor }}>
        <ZoneIcon fontSize="small" />
        <Typography fontWeight={900} fontSize={13}>{String(data.label || 'Project Zone')}</Typography>
        {Boolean(data.projectName) && <Chip size="small" label={String(data.projectName)} sx={{ color: '#bae6fd', bgcolor: '#164e63' }} />}
      </Stack>
    </Box>
  );
}

const nodeTypes = { asset: AssetNode, zone: ZoneNode };

function PipelineEdge(props: EdgeProps) {
  const {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    markerEnd,
    selected,
    label,
  } = props;
  const data = (props.data || {}) as Record<string, unknown>;
  const lineStyle = String(data.lineStyle || 'smoothstep');
  const linePattern = String(data.linePattern || 'solid');
  const animationType = String(data.animationType || 'flow');
  const protocol = String(data.protocol || 'ethernet').toUpperCase();
  const dataType = String(data.dataType || 'telemetry').replace('_', ' ');
  const showLabel = data.showLabel !== false;
  const stroke = String(props.style?.stroke || '#60a5fa');

  const pathResult = lineStyle === 'straight'
    ? getStraightPath({ sourceX, sourceY, targetX, targetY })
    : lineStyle === 'default'
      ? getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
      : getSmoothStepPath({
        sourceX,
        sourceY,
        targetX,
        targetY,
        sourcePosition,
        targetPosition,
        borderRadius: lineStyle === 'step' ? 0 : 8,
      });
  const [edgePath, labelX, labelY] = pathResult;

  const animationStyle: React.CSSProperties = {};
  if (linePattern === 'dashed') {
    animationStyle.strokeDasharray = '12 8';
  } else if (linePattern === 'dotted') {
    animationStyle.strokeDasharray = '2 8';
    animationStyle.strokeLinecap = 'round';
  } else if (linePattern === 'dash_dot') {
    animationStyle.strokeDasharray = '14 7 2 7';
  }

  const packetConfig: Record<string, { duration: number; count: number }> = {
    slow: { duration: 4.5, count: 2 },
    flow: { duration: 2.4, count: 3 },
    fast_flow: { duration: 1.05, count: 4 },
    reverse: { duration: 2.4, count: 3 },
    bidirectional: { duration: 2.8, count: 3 },
    burst: { duration: 1.5, count: 7 },
  };
  const packets = packetConfig[animationType];

  const renderPackets = (direction: 'forward' | 'reverse', opacity = 1) => {
    if (!packets) return null;
    return Array.from({ length: packets.count }).map((_, index) => (
      <circle
        key={`${direction}-${index}`}
        r={animationType === 'burst' ? 4.5 : 4}
        fill={direction === 'forward' ? stroke : '#f59e0b'}
        stroke="#ffffff"
        strokeWidth={1}
        opacity={opacity}
        style={{ filter: `drop-shadow(0 0 4px ${direction === 'forward' ? stroke : '#f59e0b'})` }}
      >
        <animateMotion
          path={edgePath}
          dur={`${packets.duration}s`}
          begin={`${-(index * packets.duration / packets.count)}s`}
          repeatCount="indefinite"
          calcMode="linear"
          keyPoints={direction === 'forward' ? '0;1' : '1;0'}
          keyTimes="0;1"
        />
      </circle>
    ));
  };

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        style={{
          ...props.style,
          stroke,
          strokeWidth: selected ? 4 : Number(props.style?.strokeWidth || 2),
          ...animationStyle,
        }}
      />
      {renderPackets(animationType === 'reverse' ? 'reverse' : 'forward')}
      {animationType === 'bidirectional' && renderPackets('reverse', 0.9)}
      {showLabel && <EdgeLabelRenderer>
        <Box
          className="nodrag nopan"
          sx={{
            position: 'absolute',
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            px: 0.8,
            py: 0.35,
            borderRadius: 1,
            bgcolor: 'background.paper',
            border: '1px solid',
            borderColor: selected ? 'primary.main' : 'divider',
            color: 'text.primary',
            fontSize: 9,
            fontWeight: 800,
            pointerEvents: 'all',
            boxShadow: 2,
            whiteSpace: 'nowrap',
          }}
        >
          {String(label || 'Data Flow')} · {protocol} · {dataType}
        </Box>
      </EdgeLabelRenderer>}
    </>
  );
}

const edgeTypes = { pipeline: PipelineEdge };

function readDiagram(): SavedDiagram {
  if (typeof window === 'undefined') return { nodes: [], edges: [] };
  try {
    const saved = localStorage.getItem(STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    if (saved && !localStorage.getItem(STORAGE_KEY)) {
      localStorage.setItem(STORAGE_KEY, saved);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
    }
    const parsed = JSON.parse(saved || '{}');
    return {
      nodes: Array.isArray(parsed.nodes) ? parsed.nodes : [],
      edges: Array.isArray(parsed.edges)
        ? parsed.edges.map((edge: Edge) => ({
          ...edge,
          type: 'pipeline',
          animated: false,
          data: {
            protocol: 'ethernet',
            dataType: 'telemetry',
            lineStyle: edge.type === 'pipeline' ? (edge.data?.lineStyle || 'smoothstep') : (edge.type || 'smoothstep'),
            linePattern: edge.data?.linePattern || 'solid',
            showLabel: edge.data?.showLabel !== false,
            animationType: edge.data?.animationType || (edge.animated ? 'flow' : 'static'),
            ...(edge.data || {}),
          },
        }))
        : [],
    };
  } catch {
    return { nodes: [], edges: [] };
  }
}

export default function ProjectMonitoringPage() {
  const router = useRouter();
  const pageRef = useRef<HTMLDivElement | null>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState<DiagramNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [fleet, setFleet] = useState<FleetEdge[]>([]);
  const [mode, setMode] = useState<EditorMode>('edit');
  const [selectedNodeId, setSelectedNodeId] = useState('');
  const [selectedEdgeId, setSelectedEdgeId] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [savedMessage, setSavedMessage] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [reactFlowInstance, setReactFlowInstance] = useState<ReactFlowInstance<DiagramNode, Edge> | null>(null);
  const [edgeContextMenu, setEdgeContextMenu] = useState<{
    mouseX: number;
    mouseY: number;
    projectKey: string;
    projectName: string;
  } | null>(null);

  const projects = useMemo(() => {
    const map = new Map<string, string>();
    fleet.forEach((edge) => map.set(edge.project_id, edge.project_name));
    return Array.from(map.entries());
  }, [fleet]);

  const allCameras = useMemo(
    () => fleet.flatMap((edge) => (edge.cameras || []).map((camera) => ({ camera, edge }))),
    [fleet],
  );

  const loadFleet = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      const response = await aiFetch('/admin/edges?limit=200');
      if (!response.ok) throw new Error(`Unable to load project resources (${response.status})`);
      const body = await response.json();
      setFleet(Array.isArray(body.data) ? body.data : []);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Unable to load project resources');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const saved = readDiagram();
    setNodes(saved.nodes);
    setEdges(saved.edges);
    void loadFleet();
  }, [loadFleet, setEdges, setNodes]);

  useEffect(() => {
    const handleFullscreenChange = () => setIsFullscreen(document.fullscreenElement === pageRef.current);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  const displayNodes = useMemo(() => nodes.map((node) => {
    if (node.type !== 'asset') return node;
    const assetType = String(node.data.assetType);
    const resourceId = String(node.data.resourceId || '');
    if (assetType === 'edge') {
      const resource = fleet.find((edge) => edge.id === resourceId);
      return {
        ...node,
        data: {
          ...node.data,
          liveStatus: resource?.status,
          label: resource ? resource.name : node.data.label,
        },
      };
    }
    if (assetType === 'camera') {
      const match = allCameras.find(({ camera }) => camera.id === resourceId);
      return {
        ...node,
        data: {
          ...node.data,
          liveStatus: match?.camera.enabled ? match.camera.status : match ? 'disabled' : undefined,
          label: match ? (match.camera.name || match.camera.camera_key) : node.data.label,
        },
      };
    }
    return node;
  }).map((node) => ({
    ...node,
    draggable: mode === 'edit',
    selectable: mode === 'edit',
    data: { ...node.data, editorMode: mode },
  })), [allCameras, fleet, mode, nodes]);

  const selectedNode = nodes.find((node) => node.id === selectedNodeId);
  const selectedEdge = edges.find((edge) => edge.id === selectedEdgeId);

  const addAsset = (assetType: AssetType, position?: { x: number; y: number }) => {
    const count = nodes.filter((node) => node.type === 'asset' && node.data.assetType === assetType).length + 1;
    const node: DiagramNode = {
      id: `asset:${crypto.randomUUID()}`,
      type: 'asset',
      position: position || { x: 520 + (count % 4) * 260, y: 220 + Math.floor(count / 4) * 120 },
      data: {
        assetType,
        label: `${assetCatalog.find((item) => item.type === assetType)?.label || assetType} ${count}`,
        projectId: '',
        resourceId: '',
      },
      zIndex: 10,
    };
    setNodes((current) => [...current, node]);
    setSelectedNodeId(node.id);
  };

  const addZone = (position?: { x: number; y: number }) => {
    const count = nodes.filter((node) => node.type === 'zone').length + 1;
    const node: DiagramNode = {
      id: `zone:${crypto.randomUUID()}`,
      type: 'zone',
      position: position || { x: 380 + count * 30, y: 160 + count * 30 },
      style: { width: 900, height: 600 },
      data: { label: `Project Zone ${count}`, projectId: '', projectName: '', zoneColor: '#0891b2' },
      zIndex: -10,
    };
    setNodes((current) => [...current, node]);
    setSelectedNodeId(node.id);
  };

  const updateSelectedNode = (patch: Record<string, unknown>) => {
    if (!selectedNodeId) return;
    setNodes((current) => current.map((node) => (
      node.id === selectedNodeId ? { ...node, data: { ...node.data, ...patch } } : node
    )));
  };

  const updateSelectedEdge = (patch: Partial<Edge>, dataPatch: Record<string, unknown> = {}) => {
    if (!selectedEdgeId) return;
    setEdges((current) => current.map((edge) => (
      edge.id === selectedEdgeId
        ? { ...edge, ...patch, data: { ...(edge.data || {}), ...dataPatch } }
        : edge
    )));
  };

  const reverseSelectedEdge = () => {
    if (!selectedEdgeId) return;
    setEdges((current) => current.map((edge) => (
      edge.id === selectedEdgeId
        ? { ...edge, source: edge.target, target: edge.source }
        : edge
    )));
  };

  const mapProject = (projectId: string) => {
    const projectName = projects.find(([id]) => id === projectId)?.[1] || '';
    updateSelectedNode({ projectId, projectName, resourceId: '' });
  };

  const saveDiagram = () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ nodes, edges }));
    setSavedMessage('Layout saved');
    window.setTimeout(() => setSavedMessage(''), 1800);
  };

  const onConnect = useCallback(
    (connection: Connection) => setEdges((current) => addEdge({
      ...connection,
      type: 'pipeline',
      label: 'Data Flow',
      animated: false,
      data: { protocol: 'ethernet', dataType: 'telemetry', lineStyle: 'smoothstep', linePattern: 'solid', showLabel: true, animationType: 'flow' },
      style: { stroke: '#60a5fa', strokeWidth: 2 },
    }, current)),
    [setEdges],
  );

  const beginPaletteDrag = (event: React.DragEvent, itemType: AssetType | 'zone') => {
    event.dataTransfer.setData('application/x-tianyan-monitoring-node', itemType);
    event.dataTransfer.effectAllowed = 'copy';
  };

  const handleCanvasDrop = (event: React.DragEvent) => {
    event.preventDefault();
    if (!reactFlowInstance || mode !== 'edit') return;
    const itemType = event.dataTransfer.getData('application/x-tianyan-monitoring-node') as AssetType | 'zone';
    if (!itemType) return;
    const position = reactFlowInstance.screenToFlowPosition({ x: event.clientX, y: event.clientY });
    if (itemType === 'zone') {
      addZone(position);
    } else if (assetCatalog.some((item) => item.type === itemType)) {
      addAsset(itemType, position);
    }
  };

  const clearDiagram = () => {
    if (!window.confirm('Clear the entire monitoring diagram?')) return;
    setNodes([]);
    setEdges([]);
    setSelectedNodeId('');
    setSelectedEdgeId('');
    localStorage.removeItem(STORAGE_KEY);
  };

  const changeMode = (nextMode: EditorMode) => {
    setMode(nextMode);
    setSelectedNodeId('');
    setSelectedEdgeId('');
    setNodes((current) => current.map((node) => ({ ...node, selected: false })));
    setEdges((current) => current.map((edge) => ({ ...edge, selected: false })));
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await pageRef.current?.requestFullscreen();
      }
    } catch {
      setError('Fullscreen mode is not available in this browser.');
    }
  };

  return (
    <ProtectedRoute requireSystemAdmin>
      <Box ref={pageRef} sx={{ width: '100%', height: '100vh', bgcolor: '#020617', position: 'relative', overflow: 'hidden' }}>
        {!isFullscreen && <Paper sx={{ position: 'absolute', top: 12, left: 12, right: 12, zIndex: 30, px: 2, py: 1, bgcolor: 'rgba(15,23,42,.96)' }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" gap={2}>
            <Box>
              <Typography color="#f8fafc" fontWeight={900}>Project &amp; Edge Monitoring — Big Picture</Typography>
              <Typography color="#94a3b8" fontSize={11}>Draw the factory topology, then map Project, Edge, and Camera resources.</Typography>
            </Box>
            <Stack direction="row" gap={1} alignItems="center">
              {savedMessage && <Chip color="success" size="small" label={savedMessage} />}
              <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, value) => value && changeMode(value)}>
                <ToggleButton value="edit">Edit</ToggleButton>
                <ToggleButton value="monitor">Monitor</ToggleButton>
              </ToggleButtonGroup>
              <Button
                startIcon={isFullscreen ? <FullscreenExitIcon /> : <FullscreenIcon />}
                variant="outlined"
                onClick={() => void toggleFullscreen()}
              >
                {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
              </Button>
              <Button startIcon={<SaveIcon />} variant="contained" onClick={saveDiagram}>Save Layout</Button>
            </Stack>
          </Stack>
        </Paper>}

        {mode === 'edit' && (
          <Paper sx={{ position: 'absolute', top: isFullscreen ? 12 : 82, bottom: 12, left: 12, width: 210, zIndex: 25, p: 1.5, overflowY: 'auto', bgcolor: 'rgba(15,23,42,.96)' }}>
            <Typography color="#e2e8f0" fontWeight={900} mb={1}>Asset Palette</Typography>
            <Button
              fullWidth
              draggable
              startIcon={<ZoneIcon />}
              variant="outlined"
              onClick={() => addZone()}
              onDragStart={(event) => beginPaletteDrag(event, 'zone')}
              sx={{ mb: 1, justifyContent: 'flex-start', cursor: 'grab', '&:active': { cursor: 'grabbing' } }}
            >
              Project Zone
            </Button>
            <Divider sx={{ my: 1.2 }} />
            <Stack gap={0.75}>
              {assetCatalog.map((item) => (
                <Button
                  key={item.type}
                  fullWidth
                  draggable
                  startIcon={assetIcon(item.type)}
                  variant="text"
                  onClick={() => addAsset(item.type)}
                  onDragStart={(event) => beginPaletteDrag(event, item.type)}
                  sx={{ justifyContent: 'flex-start', color: '#cbd5e1', cursor: 'grab', '&:active': { cursor: 'grabbing' } }}
                >
                  {item.label}
                </Button>
              ))}
            </Stack>
            <Divider sx={{ my: 1.5 }} />
            <Typography color="#64748b" fontSize={10}>Drag from a node handle to another node to draw a connection.</Typography>
            <Button color="error" size="small" onClick={clearDiagram} sx={{ mt: 2 }}>Clear Diagram</Button>
          </Paper>
        )}

        {mode === 'edit' && (selectedNode || selectedEdge) && (
          <Paper sx={{ position: 'absolute', top: isFullscreen ? 12 : 82, bottom: 12, right: 12, width: 300, zIndex: 25, p: 2, overflowY: 'auto', bgcolor: 'rgba(15,23,42,.97)' }}>
            <Typography color="#e2e8f0" fontWeight={900}>Properties &amp; Mapping</Typography>
            <Typography color="#64748b" fontSize={10} mb={2}>{selectedNode?.id || selectedEdge?.id}</Typography>
            {selectedNode && <Stack gap={2}>
              <TextField size="small" label="Display name" value={String(selectedNode.data.label || '')} onChange={(event) => updateSelectedNode({ label: event.target.value })} />
              <TextField select size="small" label="Project" value={String(selectedNode.data.projectId || '')} onChange={(event) => mapProject(event.target.value)}>
                <MenuItem value="">Not mapped</MenuItem>
                {projects.map(([id, name]) => <MenuItem key={id} value={id}>{name}</MenuItem>)}
              </TextField>

              {selectedNode.type === 'asset' && selectedNode.data.assetType === 'edge' && (
                <TextField select size="small" label="Map Edge" value={String(selectedNode.data.resourceId || '')} onChange={(event) => updateSelectedNode({ resourceId: event.target.value })}>
                  <MenuItem value="">Not mapped</MenuItem>
                  {fleet
                    .filter((edge) => !selectedNode.data.projectId || edge.project_id === selectedNode.data.projectId)
                    .map((edge) => <MenuItem key={edge.id} value={edge.id}>{edge.project_name} · {edge.name}</MenuItem>)}
                </TextField>
              )}

              {selectedNode.type === 'asset' && selectedNode.data.assetType === 'camera' && (
                <TextField select size="small" label="Map Camera" value={String(selectedNode.data.resourceId || '')} onChange={(event) => updateSelectedNode({ resourceId: event.target.value })}>
                  <MenuItem value="">Not mapped</MenuItem>
                  {allCameras
                    .filter(({ edge }) => !selectedNode.data.projectId || edge.project_id === selectedNode.data.projectId)
                    .map(({ edge, camera }) => (
                      <MenuItem key={camera.id} value={camera.id}>{edge.name} · {camera.name || camera.camera_key}</MenuItem>
                    ))}
                </TextField>
              )}

              {selectedNode.type === 'zone' && (
                <>
                  <TextField
                    size="small"
                    type="color"
                    label="Zone color"
                    value={String(selectedNode.data.zoneColor || '#0891b2')}
                    onChange={(event) => updateSelectedNode({ zoneColor: event.target.value })}
                    InputLabelProps={{ shrink: true }}
                  />
                  <Alert severity="info">Resize this panel and place related infrastructure inside it. Mapping the panel identifies which Project the zone represents.</Alert>
                </>
              )}
            </Stack>}

            {selectedEdge && <Stack gap={2}>
              <TextField
                size="small"
                label="Flow name"
                value={String(selectedEdge.label || '')}
                onChange={(event) => updateSelectedEdge({ label: event.target.value })}
                helperText="Label displayed on the pipeline."
              />
              <TextField
                select
                size="small"
                label="Protocol"
                value={String(selectedEdge.data?.protocol || 'ethernet')}
                onChange={(event) => updateSelectedEdge({}, { protocol: event.target.value })}
              >
                <MenuItem value="ethernet">Ethernet</MenuItem>
                <MenuItem value="tcp_ip">TCP/IP</MenuItem>
                <MenuItem value="mqtt">MQTT</MenuItem>
                <MenuItem value="rtsp">RTSP</MenuItem>
                <MenuItem value="http">HTTP / HTTPS</MenuItem>
                <MenuItem value="modbus_tcp">Modbus TCP</MenuItem>
                <MenuItem value="opc_ua">OPC UA</MenuItem>
                <MenuItem value="power">Power</MenuItem>
                <MenuItem value="custom">Custom</MenuItem>
              </TextField>
              <TextField
                select
                size="small"
                label="Data type"
                value={String(selectedEdge.data?.dataType || 'telemetry')}
                onChange={(event) => updateSelectedEdge({}, { dataType: event.target.value })}
              >
                <MenuItem value="video">Video Stream</MenuItem>
                <MenuItem value="telemetry">Telemetry</MenuItem>
                <MenuItem value="command">Command / Control</MenuItem>
                <MenuItem value="event">Event / Alarm</MenuItem>
                <MenuItem value="file">File / Model</MenuItem>
                <MenuItem value="power">Electrical Power</MenuItem>
                <MenuItem value="custom">Custom Data</MenuItem>
              </TextField>
              <TextField
                select
                size="small"
                label="Line style"
                value={String(selectedEdge.data?.lineStyle || 'smoothstep')}
                onChange={(event) => updateSelectedEdge({ type: 'pipeline' }, { lineStyle: event.target.value })}
              >
                <MenuItem value="smoothstep">Smooth Step</MenuItem>
                <MenuItem value="step">Step</MenuItem>
                <MenuItem value="straight">Straight</MenuItem>
                <MenuItem value="default">Bezier</MenuItem>
              </TextField>
              <TextField
                select
                size="small"
                label="Line pattern"
                value={String(selectedEdge.data?.linePattern || 'solid')}
                onChange={(event) => updateSelectedEdge({ type: 'pipeline' }, { linePattern: event.target.value })}
              >
                <MenuItem value="solid">Solid</MenuItem>
                <MenuItem value="dashed">Dashed</MenuItem>
                <MenuItem value="dotted">Dotted</MenuItem>
                <MenuItem value="dash_dot">Dash-Dot</MenuItem>
              </TextField>
              <TextField
                select
                size="small"
                label="Flow animation"
                value={String(selectedEdge.data?.animationType || 'flow')}
                onChange={(event) => updateSelectedEdge({ type: 'pipeline', animated: false }, { animationType: event.target.value })}
              >
                <MenuItem value="static">No Data Flow</MenuItem>
                <MenuItem value="slow">Slow Packets</MenuItem>
                <MenuItem value="flow">Normal Packets</MenuItem>
                <MenuItem value="fast_flow">Fast Packets</MenuItem>
                <MenuItem value="reverse">Reverse Packets</MenuItem>
                <MenuItem value="bidirectional">Bidirectional Packets</MenuItem>
                <MenuItem value="burst">Burst / High Traffic</MenuItem>
              </TextField>
              <TextField
                size="small"
                type="color"
                label="Pipeline color"
                value={String(selectedEdge.style?.stroke || '#60a5fa')}
                onChange={(event) => updateSelectedEdge({ style: { ...selectedEdge.style, stroke: event.target.value, strokeWidth: 2 } })}
                InputLabelProps={{ shrink: true }}
              />
              <FormControlLabel
                control={
                  <Switch
                    checked={selectedEdge.data?.showLabel !== false}
                    onChange={(event) => updateSelectedEdge({ type: 'pipeline' }, { showLabel: event.target.checked })}
                  />
                }
                label="Show pipeline label"
              />
              <Button variant="outlined" onClick={reverseSelectedEdge}>Reverse Source ↔ Target</Button>
              <Alert severity="info">
                Direction follows Source → Target. Animated particles show the configured data-flow direction.
              </Alert>
            </Stack>}
          </Paper>
        )}

        {isLoading && <Box sx={{ position: 'absolute', inset: 0, zIndex: 40, display: 'grid', placeItems: 'center', bgcolor: 'rgba(2,6,23,.65)' }}><CircularProgress /></Box>}
        {error && <Alert severity="error" sx={{ position: 'absolute', top: isFullscreen ? 12 : 84, left: '50%', transform: 'translateX(-50%)', zIndex: 40 }}>{error}</Alert>}

        <ReactFlowThemeScope sx={{ position: 'absolute', inset: 0, pt: isFullscreen ? 0 : '70px', pl: mode === 'edit' ? '225px' : 0, pr: mode === 'edit' && (selectedNode || selectedEdge) ? '315px' : 0 }}>
          <ReactFlow
            nodes={displayNodes}
            edges={edges}
            onNodesChange={(changes) => {
              if (mode === 'edit') onNodesChange(changes);
            }}
            onEdgesChange={(changes) => {
              if (mode === 'edit') onEdgesChange(changes);
            }}
            onConnect={onConnect}
            onInit={setReactFlowInstance}
            onDragOver={(event) => {
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
            }}
            onDrop={handleCanvasDrop}
            onSelectionChange={({ nodes: selectedNodes, edges: selectedEdges }) => {
              setSelectedNodeId(selectedNodes[0]?.id || '');
              setSelectedEdgeId(selectedEdges[0]?.id || '');
            }}
            onNodeContextMenu={(event, node) => {
              if (node.type !== 'asset' || node.data.assetType !== 'edge') return;
              const mappedEdge = fleet.find((edge) => edge.id === node.data.resourceId);
              if (!mappedEdge?.project_key) return;
              event.preventDefault();
              setEdgeContextMenu({
                mouseX: event.clientX + 2,
                mouseY: event.clientY - 6,
                projectKey: mappedEdge.project_key,
                projectName: mappedEdge.project_name,
              });
            }}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            nodesDraggable={mode === 'edit'}
            nodesConnectable={mode === 'edit'}
            elementsSelectable={mode === 'edit'}
            deleteKeyCode={mode === 'edit' ? ['Backspace', 'Delete'] : null}
            minZoom={0.05}
            maxZoom={2}
            fitView
            fitViewOptions={{ padding: 0.15 }}
            defaultEdgeOptions={{ type: 'smoothstep' }}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#1e293b" gap={28} />
            <Controls />
            <MiniMap pannable zoomable nodeColor={(node) => node.type === 'zone' ? '#155e75' : '#475569'} />
            <Box sx={{ position: 'absolute', right: 12, bottom: 12, zIndex: 5, pointerEvents: 'none' }}>
              <Chip icon={<FitScreenIcon />} label={mode === 'edit' ? 'EDIT MODE' : 'LIVE MONITOR'} color={mode === 'edit' ? 'primary' : 'success'} />
            </Box>
          </ReactFlow>
        </ReactFlowThemeScope>

        {isFullscreen && (
          <Button
            aria-label="Exit fullscreen"
            title="Exit fullscreen"
            variant="contained"
            onClick={() => void toggleFullscreen()}
            sx={{ position: 'absolute', right: 16, bottom: 16, zIndex: 35, minWidth: 44, width: 44, height: 44, borderRadius: '50%', p: 0 }}
          >
            <FullscreenExitIcon />
          </Button>
        )}

        <Menu
          open={Boolean(edgeContextMenu)}
          onClose={() => setEdgeContextMenu(null)}
          anchorReference="anchorPosition"
          anchorPosition={edgeContextMenu ? { top: edgeContextMenu.mouseY, left: edgeContextMenu.mouseX } : undefined}
        >
          <MenuItem
            onClick={() => {
              if (!edgeContextMenu) return;
              router.push(`/index/ai-initiative/${encodeURIComponent(edgeContextMenu.projectKey)}`);
              setEdgeContextMenu(null);
            }}
          >
            <LaunchIcon fontSize="small" sx={{ mr: 1 }} />
            Go to {edgeContextMenu?.projectName || 'Project'}
          </MenuItem>
        </Menu>
      </Box>
    </ProtectedRoute>
  );
}
