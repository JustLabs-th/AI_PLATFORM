'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  MiniMap,
  ReactFlow,
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PublishIcon from '@mui/icons-material/Publish';
import SaveIcon from '@mui/icons-material/Save';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import RocketLaunchOutlinedIcon from '@mui/icons-material/RocketLaunchOutlined';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import { Braces } from 'lucide-react';
import {
  workflowApi,
  WorkflowApiError,
  type RuntimeResolution,
  type WorkflowEdge,
  type WorkflowPackage,
  type WorkflowVersion,
} from '@/lib/workflowApi';
import { CodeEditor } from '@/components/CodeEditor';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import { useAlertDialog } from '@/components/AlertDialog';
import CameraPropertiesFields from '@/components/workflow/CameraPropertiesFields';
import WorkflowDeployDialog from '@/components/workflow/WorkflowDeployDialog';
import {
  isCameraType,
  keyFromName,
  newWorkflowDefinition,
  parseWorkflowDefinition,
} from '@/components/workflow/definition';
import {
  toolIcon,
  workflowNodeTypes,
} from '@/components/workflow/WorkflowNodes';
import type {
  CodeBlock,
  FlowData,
  JsonMap,
  JsonSchema,
  ToolManifest,
  Workflow,
  WorkflowDefinition,
} from '@/components/workflow/types';

export default function WorkflowTab({ projectKey, visible }: { projectKey: string; visible?: boolean }) {
  const { showAlert, dialog: alertDialog } = useAlertDialog();
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [selected, setSelected] = useState<Workflow | null>(null);
  const [tools, setTools] = useState<ToolManifest[]>([]);
  const [nodes, setNodes, onNodesChange] = useNodesState<Node<FlowData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [blocks, setBlocks] = useState<CodeBlock[]>([]);
  const [runtime, setRuntime] = useState<WorkflowDefinition['runtime']>(
    () => newWorkflowDefinition().runtime,
  );
  const [activeBlockId, setActiveBlockId] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [workflowKey, setWorkflowKey] = useState('');
  const [description, setDescription] = useState('');
  const [validation, setValidation] = useState<{ valid: boolean; messages: string[] } | null>(null);
  const [propertyNodeId, setPropertyNodeId] = useState<string | null>(null);
  const [propertyNodeName, setPropertyNodeName] = useState('');
  const [propertyValues, setPropertyValues] = useState<JsonMap>({});
  const [propertyErrors, setPropertyErrors] = useState<Record<string, string>>({});
  const [propertyEdges, setPropertyEdges] = useState<WorkflowEdge[]>([]);
  const [propertyEdgeDetail, setPropertyEdgeDetail] = useState<WorkflowEdge | null>(null);
  const [propertyCameraBusy, setPropertyCameraBusy] = useState(false);
  const [packagesOpen, setPackagesOpen] = useState(false);
  const [packageName, setPackageName] = useState('');
  const [packageVersion, setPackageVersion] = useState('');
  const [packageSuggestions, setPackageSuggestions] = useState<unknown[]>([]);
  const [packageResolution, setPackageResolution] = useState<RuntimeResolution | null>(null);
  const [packageBusy, setPackageBusy] = useState(false);
  const [deployOpen, setDeployOpen] = useState(false);
  const [deployBusy, setDeployBusy] = useState(false);
  const [versions, setVersions] = useState<WorkflowVersion[]>([]);
  const [deploymentEdges, setDeploymentEdges] = useState<WorkflowEdge[]>([]);
  const [deployVersionId, setDeployVersionId] = useState('');
  const [deployEdgeId, setDeployEdgeId] = useState('');
  const [deployEdgeDetail, setDeployEdgeDetail] = useState<WorkflowEdge | null>(null);
  const [cameraBindings, setCameraBindings] = useState<Record<string, string>>({});

  const loadWorkflows = useCallback(async () => {
    setLoading(true);
    try {
      const result = await workflowApi.listWorkflows(projectKey);
      setWorkflows(result as Workflow[]);
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to load workflows.');
    } finally {
      setLoading(false);
    }
  }, [projectKey, showAlert]);

  useEffect(() => {
    if (visible === false) return;
    void loadWorkflows();
    workflowApi.listTools()
      .then((result) => setTools(result as ToolManifest[]))
      .catch(() => setTools([]));
  }, [visible, loadWorkflows]);

  const openWorkflow = async (workflow: Workflow) => {
    setLoading(true);
    try {
      const detail = await workflowApi.getWorkflow(projectKey, workflow.workflow_key) as Workflow;
      const definition = parseWorkflowDefinition(detail.draft_json);
      setSelected(detail);
      setNodes(definition.nodes);
      setEdges(definition.edges);
      setBlocks(definition.code_blocks);
      setRuntime(definition.runtime);
      setActiveBlockId(definition.code_blocks[0]?.id || '');
      setValidation(null);
      setDirty(false);
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to open workflow.');
    } finally {
      setLoading(false);
    }
  };

  const createWorkflow = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      const workflow = await workflowApi.createWorkflow(projectKey, {
          workflow_key: workflowKey.trim(),
          name: name.trim(),
          description: description.trim(),
      });
      setCreateOpen(false);
      setName('');
      setWorkflowKey('');
      setDescription('');
      await loadWorkflows();
      await openWorkflow(workflow as Workflow);
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to create workflow.');
    } finally {
      setSaving(false);
    }
  };

  const definition = useMemo<WorkflowDefinition>(() => ({
    schema_version: 1,
    nodes,
    edges,
    code_blocks: blocks,
    runtime,
  }), [nodes, edges, blocks, runtime]);

  useEffect(() => {
    if (!packagesOpen || packageName.trim().length < 2) {
      setPackageSuggestions([]);
      return;
    }
    const timer = window.setTimeout(() => {
      workflowApi.searchPackages(packageName.trim())
        .then(setPackageSuggestions)
        .catch(() => setPackageSuggestions([]));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [packagesOpen, packageName]);

  const packageDisplayName = (item: unknown) => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object') {
      const value = item as { name?: string; package?: string };
      return value.name || value.package || '';
    }
    return '';
  };

  const setResolvedPackages = (packages: WorkflowPackage[]) => {
    setRuntime((current) => ({
      ...current,
      packages: packages.map((item) => ({
        name: item.name,
        version: item.version,
        source: item.source,
        ...(item.required_by ? { required_by: item.required_by } : {}),
      })),
    }));
    setDirty(true);
  };

  const addPackage = async () => {
    if (!selected || !packageName.trim() || !packageVersion.trim()) return;
    setPackageBusy(true);
    try {
      if (dirty && !(await saveDraft())) return;
      const packages = await workflowApi.addPackage(
        projectKey,
        selected.workflow_key,
        packageName.trim(),
        packageVersion.trim(),
      );
      setResolvedPackages(packages);
      setPackageName('');
      setPackageVersion('');
      setPackageSuggestions([]);
      setPackageResolution(null);
      const latest = await workflowApi.getWorkflow(projectKey, selected.workflow_key);
      setSelected((current) => current ? { ...current, updated_at: latest.updated_at } : current);
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to add package.');
    } finally {
      setPackageBusy(false);
    }
  };

  const removePackage = async (item: WorkflowDefinition['runtime']['packages'][number]) => {
    if (!selected || item.source !== 'user') return;
    setPackageBusy(true);
    try {
      if (dirty && !(await saveDraft())) return;
      const packages = await workflowApi.removePackage(projectKey, selected.workflow_key, item.name);
      setResolvedPackages(packages);
      setPackageResolution(null);
      const latest = await workflowApi.getWorkflow(projectKey, selected.workflow_key);
      setSelected((current) => current ? { ...current, updated_at: latest.updated_at } : current);
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to remove package.');
    } finally {
      setPackageBusy(false);
    }
  };

  const resolvePackages = async () => {
    if (!selected) return;
    setPackageBusy(true);
    try {
      const result = await workflowApi.resolvePackages(projectKey, selected.workflow_key);
      if (Array.isArray(result)) {
        setResolvedPackages(result);
        setPackageResolution({ valid: true, packages: result, conflicts: [], warnings: [] });
      } else {
        setPackageResolution(result);
        if (result.valid && Array.isArray(result.packages)) setResolvedPackages(result.packages);
      }
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to resolve packages.');
    } finally {
      setPackageBusy(false);
    }
  };

  const connectedToolNodes = useMemo(() => {
    const connectedNodeIds = new Set(
      edges.filter((edge) => edge.target === 'main').map((edge) => edge.source)
    );
    return nodes.filter((node) => connectedNodeIds.has(node.id) && node.data.kind === 'tool');
  }, [nodes, edges]);
  const cameraNodes = useMemo(
    () => nodes.filter((node) => node.data.kind === 'tool' && node.data.toolType?.toLowerCase().includes('camera')),
    [nodes],
  );
  const deployCameraNodes = useMemo(() => {
    const version = versions.find((item) => item.id === deployVersionId);
    if (!version?.definition_json) return cameraNodes;
    const versionDefinition = parseWorkflowDefinition(
      version.definition_json as unknown as Workflow['draft_json'],
    );
    return versionDefinition.nodes.filter(
      (node) => node.data.kind === 'tool' && node.data.toolType?.toLowerCase().includes('camera'),
    );
  }, [versions, deployVersionId, cameraNodes]);
  const deployEdgeCameraNodes = useMemo(
    () => deployCameraNodes.filter(
      (node) => String(node.data.config?.connection_mode || 'edge_camera') !== 'direct_rtsp',
    ),
    [deployCameraNodes],
  );

  const openDeploy = async () => {
    if (!selected) return;
    setDeployBusy(true);
    setDeployOpen(true);
    setCameraBindings({});
    setDeployEdgeDetail(null);
    try {
      const [versionList, edgeList] = await Promise.all([
        workflowApi.listVersions(projectKey, selected.workflow_key),
        workflowApi.listEdges(projectKey),
      ]);
      const orderedVersions = [...(versionList || [])].sort((a, b) => b.version_num - a.version_num);
      setVersions(orderedVersions);
      setDeploymentEdges(edgeList || []);
      setDeployVersionId(orderedVersions[0]?.id || '');
      const latestDefinition = orderedVersions[0]?.definition_json
        ? parseWorkflowDefinition(orderedVersions[0].definition_json as unknown as Workflow['draft_json'])
        : definition;
      const configuredCameras = latestDefinition.nodes.filter(
        (node) =>
          isCameraType(node.data.toolType) &&
          String(node.data.config?.connection_mode || 'edge_camera') === 'edge_camera',
      );
      const configuredEdgeIds = new Set(
        configuredCameras.map((node) => String(node.data.config?.edge_id || '')).filter(Boolean),
      );
      const defaultEdgeId = configuredEdgeIds.size === 1 ? [...configuredEdgeIds][0] : '';
      setDeployEdgeId(edgeList.some((edge) => edge.id === defaultEdgeId) ? defaultEdgeId : '');
      setCameraBindings(Object.fromEntries(
        configuredCameras
          .filter((node) => node.data.config?.camera_key)
          .map((node) => [
            node.data.nodeKey || node.id,
            String(node.data.config?.camera_key),
          ]),
      ));
    } catch (error) {
      setDeployOpen(false);
      await showAlert(error instanceof Error ? error.message : 'Failed to prepare deployment.');
    } finally {
      setDeployBusy(false);
    }
  };

  useEffect(() => {
    if (!deployOpen || !deployEdgeId) {
      setDeployEdgeDetail(null);
      return;
    }
    const edge = deploymentEdges.find((item) => item.id === deployEdgeId);
    if (!edge) return;
    setDeployBusy(true);
    workflowApi.getEdge(projectKey, edge.edge_key)
      .then((detail) => {
        setDeployEdgeDetail(detail);
      })
      .catch(async (error) => {
        await showAlert(error instanceof Error ? error.message : 'Failed to load edge cameras.');
      })
      .finally(() => setDeployBusy(false));
  }, [deployOpen, deployEdgeId, deploymentEdges, projectKey, showAlert]);

  const createDeployment = async () => {
    if (!selected || !deployVersionId || !deployEdgeId) return;
    const missingCamera = deployEdgeCameraNodes.some((node) => !cameraBindings[node.data.nodeKey || node.id]);
    if (missingCamera) {
      await showAlert('Select a camera for every Camera node before deploying.');
      return;
    }
    setDeployBusy(true);
    try {
      const parameterValues = Object.fromEntries(
        deployEdgeCameraNodes.map((node) => [
          `${node.data.nodeKey || node.id}.camera_key`,
          cameraBindings[node.data.nodeKey || node.id],
        ]),
      );
      await workflowApi.createDeployment(projectKey, {
        workflow_version_id: deployVersionId,
        edge_id: deployEdgeId,
        parameter_values: parameterValues,
        secret_bindings: {},
      });
      setDeployOpen(false);
      await showAlert('Workflow deployment queued successfully.');
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to deploy workflow.');
    } finally {
      setDeployBusy(false);
    }
  };

  const insertToolFunction = (
    node: Node<FlowData>,
    tool: ToolManifest,
    fn: NonNullable<ToolManifest['functions']>[number]
  ) => {
    const targetId = activeBlockId || blocks[0]?.id;
    if (!targetId) return;
    const nodeKey = node.data.nodeKey || node.id;
    const snippet = (fn.snippet || `${tool.type}.${fn.name}()`)
      .replaceAll('{{tool_key}}', nodeKey)
      .replaceAll('{{node_key}}', nodeKey);
    setBlocks((current) => current.map((block) => {
      if (block.id !== targetId) return block;
      const separator = block.code && !block.code.endsWith('\n') ? '\n' : '';
      return { ...block, code: `${block.code}${separator}${snippet}\n` };
    }));
    setActiveBlockId(targetId);
    setDirty(true);
  };

  const saveDraft = async () => {
    if (!selected) return false;
    setSaving(true);
    try {
      const saved = await workflowApi.saveDraft(projectKey, selected.workflow_key, {
        draft_json: definition as unknown as JsonMap,
        updated_at: selected.updated_at,
      });
      setSelected((current) => ({ ...current!, updated_at: saved.updated_at }));
      setDirty(false);
      return true;
    } catch (error) {
      const status = error instanceof WorkflowApiError ? error.status : undefined;
      await showAlert(status === 409
        ? 'This workflow was changed elsewhere. Reopen it before saving again.'
        : error instanceof Error ? error.message : 'Failed to save draft.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const validate = async () => {
    if (!selected) return;
    try {
      const result = await workflowApi.validate(
        projectKey,
        selected.workflow_key,
        definition as unknown as JsonMap,
      );
      const errors = Array.isArray(result?.errors)
        ? result.errors.map((item) => {
          if (!item || typeof item !== 'object') return String(item);
          const issue = item as { field?: string; code?: string; message?: string };
          return [issue.field || issue.code, issue.message].filter(Boolean).join(': ');
        })
        : [];
      setValidation({ valid: result?.valid === true || errors.length === 0, messages: errors });
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Validation failed.');
    }
  };

  const publish = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      if (dirty && !(await saveDraft())) return;
      await workflowApi.publish(projectKey, selected.workflow_key, 'Published from workflow editor');
      await showAlert('Workflow published successfully.');
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to publish workflow.');
    } finally {
      setSaving(false);
    }
  };

  const addTool = (tool: ToolManifest) => {
    const index = nodes.filter((node) => node.data.kind === 'tool').length;
    const keyPrefix = keyFromName(tool.type) || 'tool';
    const usedKeys = new Set(nodes.map((node) => node.data.nodeKey).filter(Boolean));
    let instanceNumber = 1;
    while (usedKeys.has(`${keyPrefix}-${instanceNumber}`)) instanceNumber += 1;
    const nodeKey = `${keyPrefix}-${instanceNumber}`;
    const displayName = tool.display_name || tool.name || tool.type;
    const schema = tool.config_schema;
    let config = Object.fromEntries(
      Object.entries(schema?.properties || {})
        .filter(([, property]) => property.default !== undefined)
        .map(([key, property]) => [key, property.default])
    );
    if (isCameraType(tool.type)) {
      config = {
        ...config,
        connection_mode: 'edge_camera',
        binding_key: nodeKey,
        transport: config.transport || 'tcp',
        reconnect_delay_sec: config.reconnect_delay_sec || 3,
      };
    }
    const configComplete = isCameraType(tool.type)
      ? Boolean(
        config.connection_mode === 'direct_rtsp'
          ? config.rtsp_url
          : config.edge_id && config.camera_key,
      )
      : (schema?.required || []).every((key) => {
        const value = config[key];
        return value !== undefined && value !== null && value !== '';
      });
    const node: Node<FlowData> = {
      id: `${tool.type}-${crypto.randomUUID()}`,
      type: 'tool',
      position: { x: 80, y: 80 + index * 100 },
      data: {
        kind: 'tool',
        label: `${displayName} ${instanceNumber}`,
        toolType: tool.type,
        nodeKey,
        config: Object.keys(config).length ? config : tool.default_config || {},
        configComplete,
      },
    };
    setNodes((current) => [...current, node]);
    setDirty(true);
  };

  const onConnect = useCallback((connection: Connection) => {
    const source = nodes.find((node) => node.id === connection.source);
    const target = nodes.find((node) => node.id === connection.target);
    if (source?.data.kind !== 'tool' || target?.data.kind !== 'main') return;
    setEdges((current) => addEdge({ ...connection, animated: true }, current));
    setDirty(true);
  }, [nodes, setEdges]);

  const removeSelectedNodes = () => {
    const ids = new Set(nodes.filter((node) => node.selected && node.data.kind !== 'main').map((node) => node.id));
    setNodes((current) => current.filter((node) => !ids.has(node.id)));
    setEdges((current) => current.filter((edge) => !ids.has(edge.source) && !ids.has(edge.target)));
    if (ids.size) setDirty(true);
  };

  const propertyNode = propertyNodeId ? nodes.find((node) => node.id === propertyNodeId) : undefined;
  const propertyTool = tools.find((tool) => tool.type === propertyNode?.data.toolType);
  const propertySchema = propertyTool?.config_schema;
  const propertyIsCamera = isCameraType(propertyNode?.data.toolType);

  const openToolProperties = (node: Node<FlowData>) => {
    if (node.data.kind !== 'tool') return;
    setPropertyNodeId(node.id);
    setPropertyNodeName(String(node.data.label || node.data.toolType || 'Tool'));
    setPropertyValues(isCameraType(node.data.toolType)
      ? {
        connection_mode: 'edge_camera',
        binding_key: node.data.nodeKey || node.id,
        transport: 'tcp',
        reconnect_delay_sec: 3,
        ...(node.data.config || {}),
      }
      : { ...(node.data.config || {}) });
    setPropertyErrors({});
    setPropertyEdgeDetail(null);
    if (isCameraType(node.data.toolType)) {
      setPropertyCameraBusy(true);
      workflowApi.listEdges(projectKey)
        .then(setPropertyEdges)
        .catch(async (error) => {
          setPropertyEdges([]);
          await showAlert(error instanceof Error ? error.message : 'Failed to load Edge devices.');
        })
        .finally(() => setPropertyCameraBusy(false));
    }
  };

  useEffect(() => {
    if (!propertyNodeId || !propertyIsCamera || propertyValues.connection_mode !== 'edge_camera') {
      setPropertyEdgeDetail(null);
      return;
    }
    const edgeId = String(propertyValues.edge_id || '');
    if (!edgeId) {
      setPropertyEdgeDetail(null);
      return;
    }
    const edge = propertyEdges.find((item) => item.id === edgeId);
    if (!edge) return;
    setPropertyCameraBusy(true);
    workflowApi.getEdge(projectKey, edge.edge_key)
      .then(setPropertyEdgeDetail)
      .catch(async (error) => {
        setPropertyEdgeDetail(null);
        await showAlert(error instanceof Error ? error.message : 'Failed to load cameras from Edge heartbeat.');
      })
      .finally(() => setPropertyCameraBusy(false));
  }, [
    propertyNodeId,
    propertyIsCamera,
    propertyValues.connection_mode,
    propertyValues.edge_id,
    propertyEdges,
    projectKey,
    showAlert,
  ]);

  const saveToolProperties = () => {
    if (!propertyNodeId) return;
    const errors: Record<string, string> = {};
    if (propertyIsCamera) {
      if (propertyValues.connection_mode === 'direct_rtsp' && !String(propertyValues.rtsp_url || '').trim()) {
        errors.rtsp_url = 'RTSP URL is required for Direct RTSP mode';
      }
      if (propertyValues.connection_mode === 'edge_camera') {
        if (!String(propertyValues.edge_id || '').trim()) errors.edge_id = 'Select an Edge device';
        if (!String(propertyValues.camera_key || '').trim()) errors.camera_key = 'Select a camera';
      }
    } else {
      for (const key of propertySchema?.required || []) {
        const value = propertyValues[key];
        if (value === undefined || value === null || value === '') errors[key] = 'Required';
      }
    }
    if (Object.keys(errors).length) {
      setPropertyErrors(errors);
      return;
    }
    const savedPropertyValues = { ...propertyValues };
    if (propertyIsCamera) {
      savedPropertyValues.binding_key = propertyNode?.data.nodeKey || propertyNode?.id || '';
      if (savedPropertyValues.connection_mode === 'edge_camera') {
        delete savedPropertyValues.rtsp_url;
      } else {
        delete savedPropertyValues.edge_id;
        delete savedPropertyValues.camera_key;
      }
    }
    setNodes((current) => current.map((node) =>
      node.id === propertyNodeId
        ? {
          ...node,
          data: {
            ...node.data,
            label: propertyNodeName.trim() || node.data.label,
            config: savedPropertyValues,
            configComplete: propertyIsCamera
              ? (
                savedPropertyValues.connection_mode === 'direct_rtsp'
                  ? Boolean(savedPropertyValues.rtsp_url)
                  : Boolean(savedPropertyValues.edge_id && savedPropertyValues.camera_key)
              )
              : true,
          },
        }
        : node
    ));
    setPropertyNodeId(null);
    setDirty(true);
  };

  if (!selected) {
    return (
      <Box>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
          <Box>
            <Typography variant="h6" fontWeight={800}>Workflows</Typography>
            <Typography variant="body2" color="text.secondary">Build Python workflows and connect runtime tools.</Typography>
          </Box>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>New Workflow</Button>
        </Stack>
        {!loading && workflows.length === 0 ? (
          <Paper variant="outlined" sx={{ p: 6, textAlign: 'center' }}>
            <Braces size={34} />
            <Typography fontWeight={750} mt={1}>No workflows yet</Typography>
            <Typography variant="body2" color="text.secondary">Create the first workflow for this project.</Typography>
          </Paper>
        ) : (
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 2 }}>
            {workflows.map((workflow) => (
              <Card key={workflow.id} variant="outlined">
                <CardActionArea onClick={() => void openWorkflow(workflow)}>
                  <CardContent>
                    <Stack direction="row" justifyContent="space-between" gap={1}>
                      <Typography fontWeight={800}>{workflow.name}</Typography>
                      <Chip size="small" label={workflow.status || 'draft'} />
                    </Stack>
                    <Typography variant="body2" color="text.secondary" mt={1} sx={{ minHeight: 40 }}>
                      {workflow.description || 'No description'}
                    </Typography>
                  </CardContent>
                </CardActionArea>
              </Card>
            ))}
          </Box>
        )}
        <Dialog open={createOpen} onClose={() => setCreateOpen(false)} fullWidth maxWidth="sm">
          <DialogTitle component="div">New Workflow</DialogTitle>
          <DialogContent>
            <Stack gap={2} pt={1}>
              <TextField
                label="Name"
                value={name}
                onChange={(event) => {
                  const nextName = event.target.value;
                  setName(nextName);
                  setWorkflowKey(keyFromName(nextName));
                }}
                autoFocus
                required
              />
              <TextField
                label="Workflow Key"
                value={workflowKey}
                helperText="Generated automatically from the workflow name"
                InputProps={{ readOnly: true }}
              />
              <TextField label="Description" value={description} onChange={(event) => setDescription(event.target.value)} multiline minRows={3} />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              variant="contained"
              disabled={!name.trim() || !workflowKey.trim() || saving}
              onClick={() => void createWorkflow()}
            >
              Create
            </Button>
          </DialogActions>
        </Dialog>
        {loading && <CenteredSpinner />}
        {alertDialog}
      </Box>
    );
  }

  return (
    <Box>
      <Stack direction={{ xs: 'column', lg: 'row' }} justifyContent="space-between" gap={1} mb={1.5}>
        <Stack direction="row" alignItems="center" gap={1}>
          <IconButton size="small" onClick={() => setSelected(null)}><ArrowBackIcon fontSize="small" /></IconButton>
          <Box>
            <Stack direction="row" gap={1} alignItems="center">
              <Typography fontWeight={850}>{selected.name}</Typography>
              {dirty && <Chip size="small" color="warning" label="Unsaved" />}
            </Stack>
            <Typography variant="caption" color="text.secondary">Connect tools to Python Main to grant capabilities.</Typography>
          </Box>
        </Stack>
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button
            size="small"
            startIcon={<Inventory2OutlinedIcon />}
            onClick={() => {
              setPackageResolution(null);
              setPackagesOpen(true);
            }}
          >
            Packages
            {runtime.packages.length > 0 ? ` (${runtime.packages.length})` : ''}
          </Button>
          <Button
            size="small"
            startIcon={<RocketLaunchOutlinedIcon />}
            onClick={() => void openDeploy()}
          >
            Deploy
          </Button>
          <Button size="small" startIcon={<CheckCircleOutlineIcon />} onClick={() => void validate()}>Validate</Button>
          <Button size="small" variant="outlined" startIcon={<SaveIcon />} disabled={saving || !dirty} onClick={() => void saveDraft()}>Save draft</Button>
          <Button size="small" variant="contained" startIcon={<PublishIcon />} disabled={saving} onClick={() => void publish()}>Publish</Button>
        </Stack>
      </Stack>

      {validation && (
        <Alert severity={validation.valid ? 'success' : 'error'} sx={{ mb: 1 }}>
          {validation.valid ? 'Workflow is valid.' : validation.messages.join(' · ') || 'Workflow is invalid.'}
        </Alert>
      )}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '210px minmax(420px, 1fr) minmax(340px, 0.72fr)' }, gap: 1.5 }}>
        <Paper
          variant="outlined"
          sx={{ p: 1.25, height: { lg: 'calc(100vh - 285px)' }, minHeight: { lg: 650 }, overflow: 'auto' }}
        >
          <Typography fontSize={12} fontWeight={850} mb={1}>TOOLS</Typography>
          {tools.length === 0 && <Typography variant="caption" color="text.secondary">No tools returned by registry.</Typography>}
          <Stack gap={0.75}>
            {tools.map((tool) => (
              <Button
                key={tool.type}
                variant="outlined"
                color="inherit"
                onClick={() => addTool(tool)}
                sx={{ justifyContent: 'flex-start', textAlign: 'left', px: 1, py: 0.8 }}
                startIcon={toolIcon(tool.type)}
              >
                <Box minWidth={0}>
                  <Typography fontSize={11} fontWeight={750} noWrap>{tool.display_name || tool.name || tool.type}</Typography>
                  <Typography fontSize={9} color="text.secondary" noWrap>{tool.category || tool.type}</Typography>
                </Box>
              </Button>
            ))}
          </Stack>
        </Paper>

        <Paper
          variant="outlined"
          sx={{
            height: { xs: 500, lg: 'calc(100vh - 285px)' },
            minHeight: { lg: 650 },
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <Tooltip title="Delete selected tool">
            <IconButton onClick={removeSelectedNodes} size="small" sx={{ position: 'absolute', right: 8, top: 8, zIndex: 5, bgcolor: 'background.paper' }}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={workflowNodeTypes}
            onNodesChange={(changes) => { onNodesChange(changes); if (changes.some((change) => change.type === 'position' && !change.dragging)) setDirty(true); }}
            onEdgesChange={(changes) => { onEdgesChange(changes); setDirty(true); }}
            onConnect={onConnect}
            onNodeDoubleClick={(_, node) => openToolProperties(node)}
            fitView
            deleteKeyCode={null}
          >
            <Background gap={18} size={1} />
            <Controls />
            <MiniMap pannable zoomable />
          </ReactFlow>
        </Paper>

        <Paper
          variant="outlined"
          sx={{
            minHeight: { lg: 'max(650px, calc(100vh - 285px))' },
            overflow: 'hidden',
            bgcolor: 'background.default',
            alignSelf: 'start',
          }}
        >
          <Box sx={{ p: 1.25, bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
              <Box>
                <Typography fontSize={12} fontWeight={850}>PYTHON NOTEBOOK</Typography>
                <Typography fontSize={10} color="text.secondary">{blocks.length} code block{blocks.length === 1 ? '' : 's'}</Typography>
              </Box>
              <Stack direction="row" gap={0.5}>
                <Tooltip title="Python runtime is not available yet">
                  <span>
                    <Button size="small" variant="outlined" startIcon={<PlayArrowIcon />} disabled>Run all</Button>
                  </span>
                </Tooltip>
                <Button
                  size="small"
                  variant="contained"
                  startIcon={<AddIcon />}
                  onClick={() => {
                    const block = { id: crypto.randomUUID(), name: `Block ${blocks.length + 1}`, code: '' };
                    setBlocks((current) => [...current, block]);
                    setActiveBlockId(block.id);
                    setDirty(true);
                  }}
                >
                  Code
                </Button>
              </Stack>
            </Stack>
          </Box>

          <Box sx={{ px: 1.25, py: 1, bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography fontSize={11} fontWeight={850}>CONNECTED FUNCTIONS</Typography>
            {connectedToolNodes.length === 0 ? (
              <Typography fontSize={9.5} color="text.secondary" sx={{ mt: 0.5 }}>
                Connect a tool to Python Main to unlock its functions.
              </Typography>
            ) : (
              <Stack gap={0.75} sx={{ mt: 0.75 }}>
                {connectedToolNodes.map((node) => {
                  const tool = tools.find((item) => item.type === node.data.toolType);
                  if (!tool) return null;
                  return (
                  <Box key={`functions-${node.id}`}>
                    <Stack direction="row" gap={0.5} alignItems="center" mb={0.5}>
                      {toolIcon(tool.type)}
                      <Typography fontSize={10} fontWeight={800}>{String(node.data.label)}</Typography>
                      <Chip
                        size="small"
                        label={node.data.nodeKey || node.id}
                        sx={{ height: 16, fontSize: 8, fontFamily: 'monospace' }}
                      />
                    </Stack>
                    <Stack direction="row" gap={0.5} flexWrap="wrap">
                      {(tool.functions || []).map((fn) => (
                        <Tooltip key={`${node.id}-${fn.name}`} title={fn.signature || fn.snippet || fn.name}>
                          <Button
                            size="small"
                            color="inherit"
                            variant="outlined"
                            onClick={() => insertToolFunction(node, tool, fn)}
                            sx={{ px: 0.8, py: 0.35, minWidth: 0, fontSize: 9.5, textTransform: 'none' }}
                          >
                            + {fn.label || fn.name}
                          </Button>
                        </Tooltip>
                      ))}
                      {!tool.functions?.length && (
                        <Typography fontSize={9.5} color="text.secondary">No functions available.</Typography>
                      )}
                    </Stack>
                  </Box>
                  );
                })}
              </Stack>
            )}
          </Box>

          <Stack gap={1.25} sx={{ p: 1.25 }}>
            {blocks.map((block, index) => (
              <Paper
                key={block.id}
                variant="outlined"
                onClick={() => setActiveBlockId(block.id)}
                sx={{
                  overflow: 'hidden',
                  borderColor: activeBlockId === block.id ? 'primary.main' : 'divider',
                  boxShadow: activeBlockId === block.id ? '0 0 0 1px rgba(25,118,210,.12)' : 'none',
                }}
              >
                <Stack
                  direction="row"
                  alignItems="center"
                  gap={0.5}
                  sx={{ px: 0.75, py: 0.5, bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}
                >
                  <Typography
                    component="span"
                    sx={{ width: 34, flexShrink: 0, fontFamily: 'monospace', fontSize: 11, color: 'text.secondary', textAlign: 'center' }}
                  >
                    [ ]
                  </Typography>
                  <TextField
                    variant="standard"
                    value={block.name}
                    onChange={(event) => {
                      setBlocks((current) => current.map((item) => item.id === block.id ? { ...item, name: event.target.value } : item));
                      setDirty(true);
                    }}
                    InputProps={{ disableUnderline: true }}
                    inputProps={{ style: { fontSize: 11, fontWeight: 700 } }}
                    sx={{ flex: 1 }}
                  />
                  <Tooltip title="Python runtime is not available yet">
                    <span><IconButton size="small" disabled><PlayArrowIcon sx={{ fontSize: 18 }} /></IconButton></span>
                  </Tooltip>
                  <Tooltip title="Move up">
                    <span>
                      <IconButton
                        size="small"
                        disabled={index === 0}
                        onClick={(event) => {
                          event.stopPropagation();
                          setBlocks((current) => {
                            const next = [...current];
                            [next[index - 1], next[index]] = [next[index], next[index - 1]];
                            return next;
                          });
                          setDirty(true);
                        }}
                      >
                        <KeyboardArrowUpIcon sx={{ fontSize: 18 }} />
                      </IconButton>
                    </span>
                  </Tooltip>
                  <Tooltip title="Move down">
                    <span>
                      <IconButton
                        size="small"
                        disabled={index === blocks.length - 1}
                        onClick={(event) => {
                          event.stopPropagation();
                          setBlocks((current) => {
                            const next = [...current];
                            [next[index], next[index + 1]] = [next[index + 1], next[index]];
                            return next;
                          });
                          setDirty(true);
                        }}
                      >
                        <KeyboardArrowDownIcon sx={{ fontSize: 18 }} />
                      </IconButton>
                    </span>
                  </Tooltip>
                  <Tooltip title="Duplicate block">
                    <IconButton
                      size="small"
                      onClick={(event) => {
                        event.stopPropagation();
                        const copy = { ...block, id: crypto.randomUUID(), name: `${block.name} copy` };
                        setBlocks((current) => [...current.slice(0, index + 1), copy, ...current.slice(index + 1)]);
                        setActiveBlockId(copy.id);
                        setDirty(true);
                      }}
                    >
                      <ContentCopyIcon sx={{ fontSize: 16 }} />
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={blocks.length === 1 ? 'A notebook needs at least one block' : 'Delete block'}>
                    <span>
                      <IconButton
                        size="small"
                        disabled={blocks.length === 1}
                        onClick={(event) => {
                          event.stopPropagation();
                          const next = blocks.filter((item) => item.id !== block.id);
                          setBlocks(next);
                          if (activeBlockId === block.id) setActiveBlockId(next[Math.max(0, index - 1)]?.id || '');
                          setDirty(true);
                        }}
                      >
                        <DeleteOutlineIcon sx={{ fontSize: 18 }} />
                      </IconButton>
                    </span>
                  </Tooltip>
                </Stack>

                <Box sx={{ display: 'grid', gridTemplateColumns: '42px minmax(0, 1fr)', bgcolor: '#1a1b26' }}>
                  <Box sx={{ pt: 1.5, textAlign: 'center', color: '#7aa2f7', fontFamily: 'monospace', fontSize: 11 }}>
                    In
                  </Box>
                  <CodeEditor
                    value={block.code}
                    minHeight={150}
                    placeholder="# เชื่อม Tool แล้วเลือก Function เพื่อเพิ่มคำสั่ง หรือเขียน Python ที่นี่"
                    onChange={(code) => {
                      setBlocks((current) => current.map((item) => item.id === block.id ? { ...item, code } : item));
                      setDirty(true);
                    }}
                  />
                </Box>
                <Box sx={{ display: 'grid', gridTemplateColumns: '42px minmax(0, 1fr)', minHeight: 30, bgcolor: 'background.paper' }}>
                  <Typography sx={{ pt: 0.75, textAlign: 'center', fontFamily: 'monospace', fontSize: 10, color: 'text.disabled' }}>
                    Out
                  </Typography>
                  <Typography sx={{ py: 0.75, fontFamily: 'monospace', fontSize: 10, color: 'text.disabled' }}>
                    Output will appear here when the Python runtime is available.
                  </Typography>
                </Box>
              </Paper>
            ))}
          </Stack>
        </Paper>
      </Box>

      <Dialog
        open={Boolean(propertyNodeId)}
        onClose={() => setPropertyNodeId(null)}
        maxWidth="sm"
        fullWidth
        PaperProps={{ sx: { borderRadius: 2, backgroundImage: 'none' } }}
      >
        <DialogTitle component="div">
          <Stack direction="row" gap={1} alignItems="center">
            {toolIcon(propertyTool?.type)}
            <Box>
              <Typography fontWeight={850}>{propertyTool?.name || propertyNode?.data.label || 'Tool'} Properties</Typography>
              <Typography variant="caption" color="text.secondary">
                {propertyTool?.type} · Settings are stored with this workflow node.
              </Typography>
            </Box>
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          <Stack gap={2} sx={{ mb: 2 }}>
            <TextField
              label="Node Name"
              value={propertyNodeName}
              onChange={(event) => setPropertyNodeName(event.target.value)}
              required
              helperText="A friendly name used to distinguish this tool on the canvas."
            />
            <TextField
              label="Node Key"
              value={propertyNode?.data.nodeKey || propertyNode?.id || ''}
              InputProps={{ readOnly: true }}
              helperText="Stable key used by generated Python functions."
            />
          </Stack>
          {propertyIsCamera ? (
            <CameraPropertiesFields
              nodeKey={propertyNode?.data.nodeKey || propertyNode?.id || ''}
              values={propertyValues}
              errors={propertyErrors}
              edges={propertyEdges}
              edgeDetail={propertyEdgeDetail}
              loading={propertyCameraBusy}
              onValuesChange={setPropertyValues}
              onErrorsChange={setPropertyErrors}
            />
          ) : !Object.keys(propertySchema?.properties || {}).length ? (
            <Alert severity="info">This tool has no configurable properties.</Alert>
          ) : (
            <Stack gap={2} sx={{ pt: 0.5 }}>
              {Object.entries(propertySchema?.properties || {}).map(([key, property]) => {
                const label = property.title || key.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
                const required = propertySchema?.required?.includes(key) || false;
                const error = propertyErrors[key];

                if (property.type === 'boolean') {
                  return (
                    <Box key={key}>
                      <FormControlLabel
                        control={
                          <Switch
                            checked={Boolean(propertyValues[key])}
                            onChange={(_, checked) => {
                              setPropertyValues((current) => ({ ...current, [key]: checked }));
                              setPropertyErrors((current) => ({ ...current, [key]: '' }));
                            }}
                          />
                        }
                        label={label}
                      />
                      {property.description && (
                        <Typography display="block" variant="caption" color="text.secondary">{property.description}</Typography>
                      )}
                    </Box>
                  );
                }

                if (property.enum?.length) {
                  return (
                    <TextField
                      key={key}
                      select
                      label={label}
                      required={required}
                      value={propertyValues[key] ?? ''}
                      onChange={(event) => {
                        setPropertyValues((current) => ({ ...current, [key]: event.target.value }));
                        setPropertyErrors((current) => ({ ...current, [key]: '' }));
                      }}
                      error={Boolean(error)}
                      helperText={error || property.description}
                    >
                      {property.enum.map((option) => (
                        <MenuItem key={String(option)} value={String(option)}>{String(option)}</MenuItem>
                      ))}
                    </TextField>
                  );
                }

                if (property.type === 'object' || property.type === 'array') {
                  return (
                    <TextField
                      key={key}
                      label={label}
                      required={required}
                      multiline
                      minRows={3}
                      value={
                        typeof propertyValues[key] === 'string'
                          ? propertyValues[key]
                          : JSON.stringify(propertyValues[key] ?? (property.type === 'array' ? [] : {}), null, 2)
                      }
                      onChange={(event) => {
                        const raw = event.target.value;
                        try {
                          setPropertyValues((current) => ({ ...current, [key]: JSON.parse(raw) }));
                          setPropertyErrors((current) => ({ ...current, [key]: '' }));
                        } catch {
                          setPropertyValues((current) => ({ ...current, [key]: raw }));
                          setPropertyErrors((current) => ({ ...current, [key]: 'Enter valid JSON' }));
                        }
                      }}
                      error={Boolean(error)}
                      helperText={error || property.description || 'JSON value'}
                    />
                  );
                }

                return (
                  <TextField
                    key={key}
                    label={label}
                    required={required}
                    type={property.type === 'number' || property.type === 'integer' ? 'number' : 'text'}
                    value={propertyValues[key] ?? ''}
                    onChange={(event) => {
                      const value = property.type === 'number' || property.type === 'integer'
                        ? (event.target.value === '' ? '' : Number(event.target.value))
                        : event.target.value;
                      setPropertyValues((current) => ({ ...current, [key]: value }));
                      setPropertyErrors((current) => ({ ...current, [key]: '' }));
                    }}
                    error={Boolean(error)}
                    helperText={error || property.description}
                  />
                );
              })}
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button color="inherit" onClick={() => setPropertyNodeId(null)}>Cancel</Button>
          <Button variant="contained" onClick={saveToolProperties}>Save properties</Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={packagesOpen}
        onClose={() => !packageBusy && setPackagesOpen(false)}
        maxWidth="md"
        fullWidth
        PaperProps={{ sx: { borderRadius: 2, backgroundImage: 'none' } }}
      >
        <DialogTitle component="div">
          <Typography fontWeight={850}>Python Packages</Typography>
          <Typography variant="caption" color="text.secondary">
            Dependencies are saved in the workflow draft and locked when publishing.
          </Typography>
        </DialogTitle>
        <DialogContent dividers>
          <Stack gap={2.5}>
            <TextField
              select
              label="Python version"
              value={runtime.python_version}
              onChange={(event) => {
                setRuntime((current) => ({ ...current, python_version: event.target.value }));
                setPackageResolution(null);
                setDirty(true);
              }}
              sx={{ maxWidth: 220 }}
            >
              <MenuItem value="3.12">Python 3.12</MenuItem>
            </TextField>

            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography fontWeight={800} fontSize={13} mb={1.5}>Add package</Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
                <Box sx={{ flex: 1, position: 'relative' }}>
                  <TextField
                    fullWidth
                    label="Package name"
                    placeholder="numpy"
                    value={packageName}
                    onChange={(event) => setPackageName(event.target.value)}
                    autoComplete="off"
                  />
                  {packageSuggestions.length > 0 && (
                    <Paper
                      elevation={8}
                      sx={{
                        position: 'absolute',
                        zIndex: 10,
                        top: '100%',
                        left: 0,
                        right: 0,
                        maxHeight: 180,
                        overflow: 'auto',
                      }}
                    >
                      {packageSuggestions.map((suggestion, index) => {
                        const suggestionName = packageDisplayName(suggestion);
                        if (!suggestionName) return null;
                        return (
                          <Button
                            key={`${suggestionName}-${index}`}
                            fullWidth
                            color="inherit"
                            onClick={() => {
                              setPackageName(suggestionName);
                              setPackageSuggestions([]);
                            }}
                            sx={{ justifyContent: 'flex-start', textTransform: 'none' }}
                          >
                            {suggestionName}
                          </Button>
                        );
                      })}
                    </Paper>
                  )}
                </Box>
                <TextField
                  label="Version constraint"
                  placeholder="==2.4.1"
                  value={packageVersion}
                  onChange={(event) => setPackageVersion(event.target.value)}
                  sx={{ width: { sm: 210 } }}
                />
                <Button
                  variant="contained"
                  disabled={packageBusy || !packageName.trim() || !packageVersion.trim()}
                  onClick={() => void addPackage()}
                >
                  Add
                </Button>
              </Stack>
              <Typography variant="caption" color="text.secondary">
                Examples: ==2.4.1, &gt;=2.4,&lt;3, ~=2.4.1
              </Typography>
            </Paper>

            <Box>
              <Stack direction="row" justifyContent="space-between" alignItems="center" mb={1}>
                <Typography fontWeight={800} fontSize={13}>
                  Workflow dependencies ({runtime.packages.length})
                </Typography>
                <Button
                  size="small"
                  variant="outlined"
                  disabled={packageBusy}
                  onClick={() => void resolvePackages()}
                >
                  Check dependencies
                </Button>
              </Stack>
              {runtime.packages.length === 0 ? (
                <Alert severity="info">No additional Python packages.</Alert>
              ) : (
                <Stack gap={0.75}>
                  {runtime.packages.map((item) => (
                    <Paper key={`${item.source}-${item.name}`} variant="outlined" sx={{ px: 1.5, py: 1 }}>
                      <Stack direction="row" alignItems="center" gap={1}>
                        <Box flex={1} minWidth={0}>
                          <Typography fontFamily="monospace" fontSize={12} fontWeight={750}>
                            {item.name} {item.version}
                          </Typography>
                          {'required_by' in item && item.required_by && (
                            <Typography variant="caption" color="text.secondary">
                              Required by {String(item.required_by)}
                            </Typography>
                          )}
                        </Box>
                        <Chip size="small" label={item.source} color={item.source === 'user' ? 'primary' : 'default'} />
                        <Tooltip title={item.source === 'user' ? 'Remove package' : 'Remove the tool node to remove this dependency'}>
                          <span>
                            <IconButton
                              size="small"
                              color="error"
                              disabled={packageBusy || item.source !== 'user'}
                              onClick={() => void removePackage(item)}
                            >
                              <DeleteOutlineIcon fontSize="small" />
                            </IconButton>
                          </span>
                        </Tooltip>
                      </Stack>
                    </Paper>
                  ))}
                </Stack>
              )}
            </Box>

            {packageResolution && (
              <Alert severity={packageResolution.valid ? 'success' : 'error'}>
                {packageResolution.valid
                  ? `Dependencies resolved successfully (${packageResolution.packages.length} packages).`
                  : `Dependency conflict: ${packageResolution.conflicts.map(String).join(' · ') || 'Unable to resolve packages.'}`}
                {packageResolution.warnings.length > 0 && (
                  <Typography component="div" variant="caption" mt={0.5}>
                    {packageResolution.warnings.map(String).join(' · ')}
                  </Typography>
                )}
              </Alert>
            )}
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, py: 2 }}>
          <Button onClick={() => setPackagesOpen(false)} disabled={packageBusy}>Close</Button>
        </DialogActions>
      </Dialog>

      <WorkflowDeployDialog
        open={deployOpen}
        busy={deployBusy}
        versions={versions}
        edges={deploymentEdges}
        versionId={deployVersionId}
        edgeId={deployEdgeId}
        edgeDetail={deployEdgeDetail}
        cameraNodes={deployEdgeCameraNodes}
        cameraBindings={cameraBindings}
        onClose={() => setDeployOpen(false)}
        onVersionChange={setDeployVersionId}
        onEdgeChange={(edgeId) => {
          setDeployEdgeId(edgeId);
          setCameraBindings({});
        }}
        onCameraBindingChange={(nodeKey, cameraKey) => setCameraBindings((current) => ({
          ...current,
          [nodeKey]: cameraKey,
        }))}
        onDeploy={() => void createDeployment()}
      />

      {saving && <CenteredSpinner />}
      {alertDialog}
    </Box>
  );
}
