'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  MenuItem,
  Paper,
  Stack,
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
import WorkflowDeployDialog from '@/components/workflow/WorkflowDeployDialog';
import {
  generateQuickSetupCode,
  keyFromName,
  newWorkflowDefinition,
  parseWorkflowDefinition,
  toApiWorkflowDefinition,
} from '@/components/workflow/definition';
import QuickSetupForm, { QUICK_SETUP_NODE_KEYS } from '@/components/workflow/QuickSetupForm';
import {
  DEFAULT_TOOL_MANIFESTS,
  ensureCameraZoneFunctions,
  getToolDefinition,
  isCameraType,
} from '@/components/workflow/tools';
import { toolIcon } from '@/components/workflow/WorkflowNodes';
import type {
  CodeBlock,
  FlowData,
  ToolManifest,
  Workflow,
  WorkflowDefinition,
} from '@/components/workflow/types';

export default function WorkflowTab({ projectKey, visible }: { projectKey: string; visible?: boolean }) {
  const { showAlert, dialog: alertDialog } = useAlertDialog();
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [selected, setSelected] = useState<Workflow | null>(null);
  const [tools, setTools] = useState<ToolManifest[]>([]);
  const [nodes, setNodes] = useState<Node<FlowData>[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [blocks, setBlocks] = useState<CodeBlock[]>([]);
  const [runtime, setRuntime] = useState<WorkflowDefinition['runtime']>(
    () => newWorkflowDefinition().runtime,
  );
  const [quickSetupExtraLogic, setQuickSetupExtraLogic] = useState('');
  const [activeBlockId, setActiveBlockId] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [workflowKey, setWorkflowKey] = useState('');
  const [description, setDescription] = useState('');
  const [validation, setValidation] = useState<{ valid: boolean; messages: string[] } | null>(null);
  const [packagesOpen, setPackagesOpen] = useState(false);
  const [packageName, setPackageName] = useState('');
  const [packageVersion, setPackageVersion] = useState('');
  const [packageSuggestions, setPackageSuggestions] = useState<unknown[]>([]);
  const [packageResolution, setPackageResolution] = useState<RuntimeResolution | null>(null);
  const [packageBusy, setPackageBusy] = useState(false);
  const [deployOpen, setDeployOpen] = useState(false);
  const [deployBusy, setDeployBusy] = useState(false);
  const [deployedDeploymentId, setDeployedDeploymentId] = useState<string | null>(null);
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
      .then((result) => setTools(ensureCameraZoneFunctions(result as ToolManifest[]) as ToolManifest[]))
      .catch(() => setTools(ensureCameraZoneFunctions(DEFAULT_TOOL_MANIFESTS) as ToolManifest[]));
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
      setQuickSetupExtraLogic(definition.quickSetup?.extraLogic || '');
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

  const editorDefinition = useMemo<WorkflowDefinition>(() => ({
    schema_version: 1,
    nodes,
    edges,
    code_blocks: blocks,
    runtime,
    quickSetup: { extraLogic: quickSetupExtraLogic },
  }), [nodes, edges, blocks, runtime, quickSetupExtraLogic]);
  const definition = useMemo(
    () => toApiWorkflowDefinition(editorDefinition),
    [editorDefinition],
  );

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
      // Persist the canonical runtime schema even when this is an old draft
      // that was opened and published without another visual edit.
      if (!(await saveDraft())) return;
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

  const connectedToolNodes = useMemo(
    () => nodes.filter((node) => node.data.kind === 'tool'),
    [nodes],
  );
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
    setDeployedDeploymentId(null);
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
        : editorDefinition;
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
      const created = await workflowApi.createDeployment(projectKey, {
        workflow_version_id: deployVersionId,
        edge_id: deployEdgeId,
        parameter_values: parameterValues,
        secret_bindings: {},
      });
      // Switch the dialog to its live status view instead of closing —
      // WorkflowDeployDialog subscribes to this deployment's WebSocket
      // status stream once deployedDeploymentId is set.
      setDeployedDeploymentId(created.id);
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
        draft_json: definition,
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
        definition,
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

  const addTool = (tool: ToolManifest, position?: { x: number; y: number }) => {
    const index = nodes.filter((node) => node.data.kind === 'tool').length;
    const displayName = tool.display_name || tool.name || tool.type;
    // node_key is generated from the node's name (not its tool type) so it
    // stays legible in generated Python snippets — same auto-derivation
    // pattern for every tool type, no separate "Node Key" field for the
    // author to see or edit. Once created it never regenerates (kept stable
    // across renames — camera/model bindings and already-authored snippets
    // reference it by this exact string), so collision-checking against a
    // numeric suffix only has to happen at creation time.
    const keyPrefix = keyFromName(displayName) || keyFromName(tool.type) || 'tool';
    const usedKeys = new Set(nodes.map((node) => node.data.nodeKey).filter(Boolean));
    let instanceNumber = 1;
    while (usedKeys.has(`${keyPrefix}-${instanceNumber}`)) instanceNumber += 1;
    const nodeKey = `${keyPrefix}-${instanceNumber}`;

    const toolDef = getToolDefinition(tool.type);
    const schema = tool.config_schema;
    const config = {
      ...(toolDef.defaultConfig ? toolDef.defaultConfig(nodeKey) : {}),
      ...Object.fromEntries(
        Object.entries(schema?.properties || {})
          .filter(([, property]) => property.default !== undefined)
          .map(([key, property]) => [key, property.default])
      ),
      ...(tool.default_config || {}),
    };

    const valResult = toolDef.validate(config, schema);
    const configComplete = valResult.valid;

    const node: Node<FlowData> = {
      id: `${tool.type}-${crypto.randomUUID()}`,
      type: 'tool',
      position: position || { x: 80, y: 80 + index * 100 },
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

  const updateNodeConfigByKey = useCallback((nodeKey: string, config: Record<string, any>) => {
    setNodes((current) => current.map((node) => (
      node.data.nodeKey === nodeKey
        ? { ...node, data: { ...node.data, config, configComplete: true } }
        : node
    )));
    setDirty(true);
  }, [setNodes]);

  // Quick Setup's code generation is manual, not automatic — regenerating on
  // every zone/extra-logic edit would silently clobber any hand-editing the
  // user did to the generated block. Generation is asked of the internal LLM
  // first (see quicksetupuc on the backend); a request failure of any kind —
  // not configured, unreachable, or output that failed the backend's
  // allowlist validator — silently falls back to the deterministic local
  // template rather than blocking the user.
  const quickSetupCameraConfig = nodes.find(
    (node) => node.data.nodeKey === QUICK_SETUP_NODE_KEYS.camera,
  )?.data.config;
  const quickSetupZones = useMemo(() => {
    const zones = quickSetupCameraConfig?.zones;
    return Array.isArray(zones)
      ? zones.map((zone: any) => ({ name: String(zone?.name || '') })).filter((zone) => zone.name)
      : [];
  }, [quickSetupCameraConfig]);
  const [quickSetupSource, setQuickSetupSource] = useState<'llm' | 'fallback' | null>(null);
  const [quickSetupGenerating, setQuickSetupGenerating] = useState(false);
  const [showConnectedFunctions, setShowConnectedFunctions] = useState(false);
  const quickSetupRequestId = useRef(0);

  const applyQuickSetupCode = useCallback((code: string, source: 'llm' | 'fallback') => {
    setQuickSetupSource(source);
    setBlocks((current) => {
      if (current.length === 0) {
        return [{ id: crypto.randomUUID(), name: 'Quick Setup', code }];
      }
      if (current[0].code === code) return current;
      return [{ ...current[0], code }, ...current.slice(1)];
    });
    setDirty(true);
  }, []);

  const generateQuickSetupCodeNow = useCallback(() => {
    if (!selected) return;
    const requestId = ++quickSetupRequestId.current;
    setQuickSetupGenerating(true);
    workflowApi.generateQuickSetupCode(projectKey, selected.workflow_key, quickSetupZones, quickSetupExtraLogic)
      .then((result) => {
        if (quickSetupRequestId.current !== requestId) return;
        applyQuickSetupCode(result.code, 'llm');
      })
      .catch(() => {
        if (quickSetupRequestId.current !== requestId) return;
        applyQuickSetupCode(generateQuickSetupCode(quickSetupCameraConfig), 'fallback');
      })
      .finally(() => {
        if (quickSetupRequestId.current === requestId) setQuickSetupGenerating(false);
      });
  }, [selected, projectKey, quickSetupZones, quickSetupExtraLogic, quickSetupCameraConfig, applyQuickSetupCode]);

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
            <Typography variant="caption" color="text.secondary">
              Quick Setup: Camera → Model → Event, configured as a form.
            </Typography>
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

      <Box>
        <QuickSetupForm
          projectKey={projectKey}
          tools={tools}
          nodes={nodes}
          onAddNode={addTool}
          onUpdateNodeConfig={updateNodeConfigByKey}
          extraLogic={quickSetupExtraLogic}
          onExtraLogicChange={(value) => {
            setQuickSetupExtraLogic(value);
            setDirty(true);
          }}
          onGenerateCode={generateQuickSetupCodeNow}
          generatingCode={quickSetupGenerating}
          onSaveDraft={() => void saveDraft()}
          saving={saving}
          dirty={dirty}
          notebookPanel={
        <Box
          sx={{
            overflow: 'hidden',
            bgcolor: 'background.default',
            borderRadius: 1,
            border: '1px solid',
            borderColor: 'divider',
          }}
        >
          <Box sx={{ p: 1.25, bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
              <Box>
                <Typography fontSize={12} fontWeight={850}>PYTHON NOTEBOOK</Typography>
                <Stack direction="row" alignItems="center" gap={0.5}>
                  <Typography fontSize={10} color="text.secondary">{blocks.length} code block{blocks.length === 1 ? '' : 's'}</Typography>
                  {quickSetupGenerating ? (
                    <Stack direction="row" alignItems="center" gap={0.4}>
                      <CircularProgress size={9} thickness={6} />
                      <Typography fontSize={10} color="text.secondary">· Generating…</Typography>
                    </Stack>
                  ) : quickSetupSource ? (
                    <Typography fontSize={10} color="text.secondary">
                      · {quickSetupSource === 'llm' ? 'Generated by AI' : 'Generated locally'}
                    </Typography>
                  ) : null}
                </Stack>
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
            <Stack
              direction="row"
              alignItems="center"
              justifyContent="space-between"
              onClick={() => setShowConnectedFunctions((value) => !value)}
              sx={{ cursor: 'pointer' }}
            >
              <Typography fontSize={11} fontWeight={850}>
                CONNECTED FUNCTIONS {connectedToolNodes.length > 0 ? `(${connectedToolNodes.length})` : ''}
              </Typography>
              {showConnectedFunctions
                ? <KeyboardArrowUpIcon sx={{ fontSize: 16 }} />
                : <KeyboardArrowDownIcon sx={{ fontSize: 16 }} />}
            </Stack>
            {!showConnectedFunctions ? null : connectedToolNodes.length === 0 ? (
              <Typography fontSize={9.5} color="text.secondary" sx={{ mt: 0.5 }}>
                Connect a tool to Python Main to unlock its functions.
              </Typography>
            ) : (
              <Stack gap={0.75} sx={{ mt: 0.75 }}>
                {connectedToolNodes.map((node) => {
                  const tool = tools.find((item) => item.type === node.data.toolType);
                  if (!tool) return null;
                  const isCamera = isCameraType(node.data.toolType);
                  const configuredZones: Array<{ id: string; name: string }> = isCamera && Array.isArray(node.data.config?.zones)
                    ? node.data.config.zones
                    : [];
                  const nodeKey = node.data.nodeKey || node.id;

                  // Filter out generic zone placeholders for camera tool
                  const baseFunctions = (tool.functions || []).filter(
                    (fn) => !isCamera || (fn.name !== 'in_zone' && fn.name !== 'filter_by_zone')
                  );

                  return (
                    <Box key={`functions-${node.id}`}>
                      <Stack direction="row" gap={0.5} alignItems="center" mb={0.5}>
                        {toolIcon(tool.type)}
                        <Typography fontSize={10} fontWeight={800}>{String(node.data.label)}</Typography>
                        <Chip
                          size="small"
                          label={nodeKey}
                          sx={{ height: 16, fontSize: 8, fontFamily: 'monospace' }}
                        />
                      </Stack>
                      <Stack direction="row" gap={0.5} flexWrap="wrap">
                        {baseFunctions.map((fn) => (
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

                        {/* Render ONLY configured ready-to-use camera zones */}
                        {configuredZones.map((zone) => {
                          const filterSnippet = `zone_matches = tools.camera.filter_by_zone("${nodeKey}", "${zone.name}", detections)`;
                          const inZoneSnippet = `inside = tools.camera.in_zone("${nodeKey}", "${zone.name}", x, y)`;

                          return (
                            <React.Fragment key={`zone-fns-${node.id}-${zone.id || zone.name}`}>
                              <Tooltip title={filterSnippet}>
                                <Button
                                  size="small"
                                  color="success"
                                  variant="outlined"
                                  onClick={() => {
                                    const targetId = activeBlockId || blocks[0]?.id;
                                    if (!targetId) return;
                                    setBlocks((current) => current.map((b) => {
                                      if (b.id !== targetId) return b;
                                      const separator = b.code && !b.code.endsWith('\n') ? '\n' : '';
                                      return { ...b, code: `${b.code}${separator}${filterSnippet}\n` };
                                    }));
                                    setActiveBlockId(targetId);
                                    setDirty(true);
                                  }}
                                  sx={{ px: 0.8, py: 0.35, minWidth: 0, fontSize: 9.5, textTransform: 'none' }}
                                >
                                  + Filter: {zone.name}
                                </Button>
                              </Tooltip>
                              <Tooltip title={inZoneSnippet}>
                                <Button
                                  size="small"
                                  color="primary"
                                  variant="outlined"
                                  onClick={() => {
                                    const targetId = activeBlockId || blocks[0]?.id;
                                    if (!targetId) return;
                                    setBlocks((current) => current.map((b) => {
                                      if (b.id !== targetId) return b;
                                      const separator = b.code && !b.code.endsWith('\n') ? '\n' : '';
                                      return { ...b, code: `${b.code}${separator}${inZoneSnippet}\n` };
                                    }));
                                    setActiveBlockId(targetId);
                                    setDirty(true);
                                  }}
                                  sx={{ px: 0.8, py: 0.35, minWidth: 0, fontSize: 9.5, textTransform: 'none' }}
                                >
                                  + Check: {zone.name}
                                </Button>
                              </Tooltip>
                            </React.Fragment>
                          );
                        })}

                        {!baseFunctions.length && !configuredZones.length && (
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
        </Box>
          }
        />
      </Box>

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
        deployedDeploymentId={deployedDeploymentId}
      />

      {saving && <CenteredSpinner />}
      {alertDialog}
    </Box>
  );
}
