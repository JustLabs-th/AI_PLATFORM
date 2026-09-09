'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Edge, Node } from '@xyflow/react';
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
  IconButton,
  MenuItem,
  Paper,
  Stack,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import RocketLaunchOutlinedIcon from '@mui/icons-material/RocketLaunchOutlined';
import { Braces } from 'lucide-react';
import {
  workflowApi,
  WorkflowApiError,
  type RuntimeResolution,
  type WorkflowEdge,
  type WorkflowPackage,
  type WorkflowVersion,
} from '@/lib/workflowApi';
import { CenteredSpinner } from '@/components/CenteredSpinner';
import { useAlertDialog } from '@/components/AlertDialog';
import WorkflowDeployDialog from '@/components/workflow/WorkflowDeployDialog';
import {
  keyFromName,
  newWorkflowDefinition,
  parseWorkflowDefinition,
  toApiWorkflowDefinition,
} from '@/components/workflow/definition';
import NodeSetupPanel from '@/components/workflow/nodeeditor/NodeSetupPanel';
import GenerateCodeTab from '@/components/workflow/notebook/GenerateCodeTab';
import DeployStatusTab from '@/components/workflow/deployment/DeployStatusTab';
import { formatPythonSource } from '@/components/workflow/pythonFormatting';
import { useWorkflowNotebook } from '@/hooks/useWorkflowNotebook';
import {
  DEFAULT_TOOL_MANIFESTS,
  ensureCameraZoneFunctions,
  getToolDefinition,
  isCameraType,
} from '@/components/workflow/tools';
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
  const [quickSetupExtraLogic, setQuickSetupExtraLogicRaw] = useState('');
  const [innerTab, setInnerTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [workflowKey, setWorkflowKey] = useState('');
  const [description, setDescription] = useState('');
  const [validation] = useState<{ valid: boolean; messages: string[] } | null>(null);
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
  // These are language/runtime conveniences, not external resources that
  // need a configured workflow node. Keep their adapters available for old
  // published workflows, but keep new Hybrid workflows focused on actual
  // integrations (Camera, Model, Event, HTTP, PLC, MQTT, DB, Storage).
  const nodePaletteTools = useMemo(
    () => {
      const order = ['camera', 'model', 'event', 'http', 'plc', 'mqtt', 'database', 'storage'];
      return tools
        // Variables is a lightweight in-memory state tool used by stateful
        // Python logic (counts, debounce, per-track state). Keep utility
        // timer/logs hidden from the node graph, but expose Variables so a
        // generated workflow can declare its state dependency explicitly.
        .filter((tool) => !['timer', 'logs'].includes(tool.type.toLowerCase()))
        .sort((left, right) => {
          const leftIndex = order.indexOf(left.type.toLowerCase());
          const rightIndex = order.indexOf(right.type.toLowerCase());
          return (leftIndex < 0 ? order.length : leftIndex) - (rightIndex < 0 ? order.length : rightIndex);
        });
    },
    [tools],
  );

  const loadWorkflows = useCallback(async () => {
    setLoading(true);
    try {
      const result = await workflowApi.listWorkflows(projectKey);
      setWorkflows(result as Workflow[]);
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to load automations.');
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
      setQuickSetupExtraLogicRaw(definition.quickSetup?.extraLogic || '');
      notebook.setActiveBlockId(definition.code_blocks[0]?.id || '');
      setDirty(false);
    } catch (error) {
      await showAlert(error instanceof Error ? error.message : 'Failed to open automation.');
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
      await showAlert(error instanceof Error ? error.message : 'Failed to create automation.');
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
  const formattedBlocks = useMemo(
    () => blocks.map((block) => ({ ...block, code: formatPythonSource(block.code) })),
    [blocks],
  );
  const definition = useMemo(
    () => toApiWorkflowDefinition({ ...editorDefinition, code_blocks: formattedBlocks }),
    [editorDefinition, formattedBlocks],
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
	const shouldPublish = dirty;
    setDeployBusy(true);
    setDeployOpen(true);
    setDeployedDeploymentId(null);
    setCameraBindings({});
    setDeployEdgeDetail(null);
    try {
	  const validationResult = await workflowApi.validate(projectKey, selected.workflow_key, definition);
	  const validationErrors = Array.isArray(validationResult.errors) ? validationResult.errors : [];
	  if (!validationResult.valid || validationErrors.length > 0) {
		setDeployOpen(false);
		await showAlert(validationErrors.map((item) => {
		  if (!item || typeof item !== 'object') return String(item);
		  const issue = item as { field?: string; message?: string };
		  return [issue.field, issue.message].filter(Boolean).join(': ');
		}).join(' · ') || 'Automation validation failed.');
		return;
	  }
	  if (shouldPublish && !(await saveDraft())) {
		setDeployOpen(false);
		return;
	  }
	  let versionList = await workflowApi.listVersions(projectKey, selected.workflow_key);
	  const latestPublished = [...versionList].sort((a, b) => b.version_num - a.version_num)[0];
	  const definitionChanged = !latestPublished ||
		JSON.stringify(latestPublished.definition_json) !== JSON.stringify(definition);
	  if (shouldPublish || definitionChanged) {
		const published = await workflowApi.publish(
		  projectKey,
		  selected.workflow_key,
		  definition,
		  'Published automatically for deployment',
		);
		versionList = [published, ...versionList.filter((item) => item.id !== published.id)];
		// Publishing updates the workflow row's optimistic-lock timestamp.
		// Keep this editor session on that new revision; otherwise the next
		// local edit receives a false 409 "changed elsewhere" conflict.
		const latestWorkflow = await workflowApi.getWorkflow(projectKey, selected.workflow_key);
		setSelected((current) => current ? {
		  ...current,
		  updated_at: latestWorkflow.updated_at,
		  draft_json: definition as unknown as Workflow['draft_json'],
		} : current);
	  }
	  const edgeList = await workflowApi.listEdges(projectKey);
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
      await showAlert(error instanceof Error ? error.message : 'Failed to deploy automation.');
    } finally {
      setDeployBusy(false);
    }
  };

  const saveDraft = async () => {
    if (!selected) return false;
    setSaving(true);
    try {
      if (formattedBlocks.some((block, index) => block.code !== blocks[index]?.code)) {
        // Reflect exactly what will be persisted back into Monaco so users
        // never see one source while the Edge receives another.
        setBlocks(formattedBlocks);
      }
      const validationResult = await workflowApi.validate(projectKey, selected.workflow_key, definition);
      const validationErrors = Array.isArray(validationResult.errors) ? validationResult.errors : [];
      if (!validationResult.valid || validationErrors.length > 0) {
        await showAlert(validationErrors.map((item) => {
          if (!item || typeof item !== 'object') return String(item);
          const issue = item as { field?: string; message?: string };
          return [issue.field, issue.message].filter(Boolean).join(': ');
        }).join(' · ') || 'Python or workflow validation failed.');
        return false;
      }
      const saved = await workflowApi.saveDraft(projectKey, selected.workflow_key, {
        draft_json: definition,
        updated_at: selected.updated_at,
      });
      setSelected((current) => ({
        ...current!,
        updated_at: saved.updated_at,
        draft_json: definition as unknown as Workflow['draft_json'],
      }));
      setDirty(false);
      return true;
    } catch (error) {
      const status = error instanceof WorkflowApiError ? error.status : undefined;
      await showAlert(status === 409
        ? 'This automation was changed elsewhere. Reopen it before saving again.'
        : error instanceof Error ? error.message : 'Failed to save draft.');
      return false;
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

  const removeNodeByKey = useCallback((nodeKey: string) => {
    setNodes((current) => current.filter((node) => node.data.nodeKey !== nodeKey));
    setDirty(true);
  }, [setNodes]);

  // Code generation is manual, not automatic — regenerating on every
  // zone/extra-logic edit would silently clobber any hand-editing the user
  // did to the generated block. Generation is asked of the internal LLM
  // first (see quicksetupuc on the backend); a request failure of any kind —
  // not configured, unreachable, or output that failed the backend's
  // allowlist validator — silently falls back to the deterministic local
  // template rather than blocking the user.
  const notebook = useWorkflowNotebook({
    projectKey,
    selected,
    nodes,
    blocks,
    setBlocks,
    quickSetupExtraLogic,
    setQuickSetupExtraLogicRaw,
    setDirty,
  });

  if (!selected) {
    return (
      <Box>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
          <Box>
            <Typography variant="h6" fontWeight={800}>Automations</Typography>
            <Typography variant="body2" color="text.secondary">Build Python automations and connect runtime tools.</Typography>
          </Box>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreateOpen(true)}>New Automation</Button>
        </Stack>
        {!loading && workflows.length === 0 ? (
          <Paper variant="outlined" sx={{ p: 6, textAlign: 'center' }}>
            <Braces size={34} />
            <Typography fontWeight={750} mt={1}>No automations yet</Typography>
            <Typography variant="body2" color="text.secondary">Create the first automation for this project.</Typography>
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
          <DialogTitle component="div">New Automation</DialogTitle>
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
                label="Automation Key"
                value={workflowKey}
                helperText="Generated automatically from the automation name"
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
              Configure Automation nodes, generate code, and check deploy status.
            </Typography>
          </Box>
        </Stack>
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button
            size="small"
            variant="contained"
            startIcon={<RocketLaunchOutlinedIcon />}
            disabled={saving || deployBusy}
            onClick={() => void openDeploy()}
          >
			{deployBusy ? 'Preparing...' : 'Review & Deploy'}
          </Button>
        </Stack>
      </Stack>

      {validation && (
        <Alert severity={validation.valid ? 'success' : 'error'} sx={{ mb: 1 }}>
          {validation.valid ? 'Automation is valid.' : validation.messages.join(' · ') || 'Automation is invalid.'}
        </Alert>
      )}

      <Tabs value={innerTab} onChange={(_, value) => setInnerTab(value)} sx={{ minHeight: 36, mb: 1.5 }}>
        <Tab label="Node Setup" sx={{ minHeight: 36, py: 0.5 }} />
        <Tab label="Generate Code" sx={{ minHeight: 36, py: 0.5 }} />
        <Tab label="Deploy Status" sx={{ minHeight: 36, py: 0.5 }} />
      </Tabs>

      <Box sx={{ display: innerTab === 0 ? 'block' : 'none' }}>
        <NodeSetupPanel
          projectKey={projectKey}
          tools={nodePaletteTools}
          nodes={nodes}
          onAddNode={addTool}
          onUpdateNodeConfig={updateNodeConfigByKey}
          onRemoveNode={removeNodeByKey}
        />
      </Box>
      <Box sx={{ display: innerTab === 1 ? 'block' : 'none' }}>
        <GenerateCodeTab tools={tools} notebook={notebook} setDirty={setDirty} />
      </Box>
      <Box sx={{ display: innerTab === 2 ? 'block' : 'none' }}>
        <DeployStatusTab projectKey={projectKey} workflowKey={selected.workflow_key} visible={innerTab === 2} />
      </Box>

      <Dialog
        open={packagesOpen}
        onClose={() => !packageBusy && setPackagesOpen(false)}
        maxWidth="md"
        fullWidth
        PaperProps={{ sx: { borderRadius: 2, backgroundImage: 'none' } }}
      >
        <DialogTitle component="div">
          <Typography fontWeight={850}>Workflow Runtime</Typography>
          <Typography variant="caption" color="text.secondary">
			DeepStream processes video and inference; Python processes the resulting metadata.
          </Typography>
        </DialogTitle>
        <DialogContent dividers>
          <Stack gap={2.5}>
			<Alert severity="info">
			  <strong>Hybrid runtime:</strong> DeepStream handles RTSP, TensorRT inference, tracking and zones. Python receives metadata and runs <code>main(event)</code> for business rules.
			</Alert>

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
                  Automation dependencies ({runtime.packages.length})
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
