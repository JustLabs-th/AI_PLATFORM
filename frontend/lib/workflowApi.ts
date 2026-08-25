'use client';

import { aiFetch } from '@/lib/aiAuth';

export type WorkflowJson = Record<string, unknown>;
export interface WorkflowRecord { id: string; project_id?: string; workflow_key: string; name: string; description?: string; status?: string; draft_json?: WorkflowJson | string | null; updated_at?: string }
export interface WorkflowToolManifest { type: string; name?: string; display_name?: string; description?: string; category?: string; version?: string; icon?: string; functions?: Array<{ name: string; label?: string; signature?: string; description?: string; snippet?: string }>; code_snippet?: string; default_config?: WorkflowJson; config_schema?: WorkflowJson }
export interface WorkflowPackage { name: string; version: string; source: 'base' | 'tool' | 'user' | string; required_by?: string }
export interface RuntimeResolution { valid: boolean; packages: WorkflowPackage[]; conflicts: unknown[]; warnings: unknown[]; runtime_hash?: string }
export interface WorkflowVersion { id: string; workflow_id?: string; version_num: number; change_note?: string; definition_json?: WorkflowJson | string; runtime_hash?: string; created_at?: string }
export interface RuntimeLock { id?: string; python_version: string; packages: WorkflowPackage[]; runtime_hash: string }
export interface WorkflowSession { id: string; status: string; workflow_id?: string; error?: string; created_at?: string; updated_at?: string }
export interface RuntimeInstallation { id: string; runtime_id: string; edge_id: string; status: string; progress: number; message?: string; error?: string; created_at?: string; updated_at?: string }
export interface WorkflowDeployment { id: string; workflow_version_id: string; edge_id: string; model_version_id?: string; status: string; progress?: number; message?: string; error?: string; desired_revision?: number; created_at?: string; updated_at?: string }
export interface EdgeCamera { id: string; edge_id: string; camera_key: string; enabled: boolean; status?: string; last_seen_at?: string }
export interface ProjectModelVersion { id: string; project_id: string; version_num: number; is_pretrained: boolean; task_type?: 'detect' | 'pose'; output_metadata?: Record<string, unknown>; job_id?: string; name?: string; created_at?: string }
export interface WorkflowEdge { id: string; edge_key: string; name: string; status: string; platform?: string; cameras?: EdgeCamera[] }
export interface WorkflowEvent {
  event_id: string;
  event_type: string;
  occurred_at: string;
  received_at: string;
  project_id: string;
  workflow_version_id: string;
  deployment_id: string;
  edge_id: string;
  edge_key: string;
  edge_name: string;
  schema_version: number;
  persistence_mode: 'none' | 'full_payload' | 'aggregate_only';
  source: { node_id: string; tool_key: string; camera_id?: string };
  trace?: { trace_id?: string; span_id?: string };
  payload?: WorkflowJson;
}
export interface WorkflowEventPage { data: WorkflowEvent[]; total: number; limit: number; offset: number }
export interface EventEvidence { id: string; event_id: string; kind: 'snapshot' | 'object_crop' | 'video'; status: 'processing' | 'ready' | 'failed'; content_type: string; size_bytes: number; created_at: string; url?: string }
export interface EventField { name: string; type: string; required: boolean }
export interface EventCatalogEntry {
  event_type: string;
  schema_version: number;
  workflow_version_id: string;
  count: number;
  first_seen: string;
  last_seen: string;
  fields: EventField[];
}
export type DashboardWidgetType = 'kpi' | 'line' | 'bar' | 'pie' | 'table' | 'latest_evidence';
export interface DashboardFilter { field: string; operator: 'eq' | 'ne' | 'contains'; value: unknown }
export interface DashboardWidget {
  id: string; type: DashboardWidgetType; title: string; event_type?: string; schema_version?: number;
  measure: 'count' | 'sum' | 'avg' | 'min' | 'max' | 'distinct_count'; measure_field?: string;
  dimension?: string; time_bucket?: 'hour' | 'day' | 'week' | 'month'; filters?: DashboardFilter[];
  width: 3 | 4 | 6 | 8 | 12; height?: number;
}
export interface DashboardDefinition { schema_version: 1; global_filters: { time_range: string }; widgets: DashboardWidget[] }
export interface ProjectDashboard { id: string; project_id: string; name: string; description: string; definition: DashboardDefinition; created_at: string; updated_at: string }
export interface EventAnalyticsPoint { key: string; value: number }
export interface EventAnalyticsResult { points: EventAnalyticsPoint[]; start: string; end: string }

export class WorkflowApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = 'WorkflowApiError';
  }
}

const unwrap = <T,>(body: unknown): T =>
  body && typeof body === 'object' && 'data' in body ? (body as { data: T }).data : body as T;

async function request<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await aiFetch(path, init);
  const text = await response.text();
  let body: any = {};
  try { body = text ? JSON.parse(text) : {}; } catch { body = { detail: text }; }
  if (!response.ok) {
    const fields = Array.isArray(body?.errors)
      ? body.errors.map((item: { location?: string; message?: string }) =>
        [item.location, item.message].filter(Boolean).join(': ')).filter(Boolean).join(' · ')
      : '';
    throw new WorkflowApiError(
      fields || body?.detail || body?.title || body?.message || body?.error || `Request failed (${response.status})`,
      response.status,
    );
  }
  return unwrap<T>(body);
}

async function requestEnvelope<T>(path: string): Promise<T> {
  const response = await aiFetch(path);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new WorkflowApiError(
      body?.detail || body?.title || body?.message || body?.error || `Request failed (${response.status})`,
      response.status,
    );
  }
  return body as T;
}

const project = (key: string) => `/projects/${encodeURIComponent(key)}`;
const workflow = (projectKey: string, workflowKey: string) =>
  `${project(projectKey)}/workflows/${encodeURIComponent(workflowKey)}`;

export const workflowApi = {
  listTools: () => request<WorkflowToolManifest[]>('/workflow-tools'),
  getTool: (type: string) => request<WorkflowToolManifest>(`/workflow-tools/${encodeURIComponent(type)}`),
  listWorkflows: (projectKey: string) => request<WorkflowRecord[]>(`${project(projectKey)}/workflows`),
  createWorkflow: (projectKey: string, body: { workflow_key: string; name: string; description?: string }) =>
    request<WorkflowRecord>(`${project(projectKey)}/workflows`, { method: 'POST', body }),
  getWorkflow: (projectKey: string, workflowKey: string) =>
    request<WorkflowRecord>(workflow(projectKey, workflowKey)),
  saveDraft: (projectKey: string, workflowKey: string, body: { draft_json: WorkflowJson; updated_at?: string }) =>
    request<WorkflowRecord | { updated_at: string }>(`${workflow(projectKey, workflowKey)}/draft`, { method: 'PUT', body }),
  validate: (projectKey: string, workflowKey: string, definition: WorkflowJson) =>
    request<{ valid: boolean; errors?: unknown[]; warnings?: unknown[] }>(
      `${workflow(projectKey, workflowKey)}/validate`, { method: 'POST', body: { definition_json: definition } }),
  generateQuickSetupCode: (projectKey: string, workflowKey: string, zones: Array<{ name: string }>, extraLogic: string) =>
    request<{ code: string; explanation?: string; warnings?: string[] }>(`${workflow(projectKey, workflowKey)}/quick-setup/generate-code`, {
      method: 'POST', body: { zones, extra_logic: extraLogic },
    }),
  publish: (projectKey: string, workflowKey: string, definition: WorkflowJson, changeNote = '') =>
    request<WorkflowVersion>(`${workflow(projectKey, workflowKey)}/versions`, {
	  method: 'POST', body: { definition_json: definition, change_note: changeNote },
    }),
  listVersions: (projectKey: string, workflowKey: string) =>
    request<WorkflowVersion[]>(`${workflow(projectKey, workflowKey)}/versions`),
  getVersion: (projectKey: string, workflowKey: string, version: number) =>
    request<WorkflowVersion>(`${workflow(projectKey, workflowKey)}/versions/${version}`),
  getVersionRuntime: (projectKey: string, workflowKey: string, version: number) =>
    request<RuntimeLock>(`${workflow(projectKey, workflowKey)}/versions/${version}/runtime`),
  resolveRuntime: (projectKey: string, workflowKey: string, definition: WorkflowJson) =>
    request<RuntimeResolution>(`${workflow(projectKey, workflowKey)}/resolve-runtime`, {
      method: 'POST', body: { definition_json: definition },
    }),
  searchPackages: (search: string) =>
    request<unknown[]>(`/python-packages?search=${encodeURIComponent(search)}`),
  addPackage: (projectKey: string, workflowKey: string, name: string, versionConstraint: string) =>
    request<WorkflowPackage[]>(`${workflow(projectKey, workflowKey)}/packages`, {
      method: 'POST', body: { name, version_constraint: versionConstraint },
    }),
  removePackage: (projectKey: string, workflowKey: string, packageName: string) =>
    request<WorkflowPackage[]>(`${workflow(projectKey, workflowKey)}/packages/${encodeURIComponent(packageName)}`, {
      method: 'DELETE',
    }),
  resolvePackages: (projectKey: string, workflowKey: string) =>
    request<RuntimeResolution | WorkflowPackage[]>(`${workflow(projectKey, workflowKey)}/packages/resolve`, {
      method: 'POST',
    }),
  installRuntime: (projectKey: string, runtimeId: string, edgeId: string) =>
    request<RuntimeInstallation>(`${project(projectKey)}/workflow-runtimes/${encodeURIComponent(runtimeId)}/install`, {
      method: 'POST', body: { edge_id: edgeId },
    }),
  getInstallation: (id: string) =>
    request<RuntimeInstallation>(`/runtime-installations/${encodeURIComponent(id)}`),
  retryInstallation: (id: string) =>
    request<RuntimeInstallation>(`/runtime-installations/${encodeURIComponent(id)}/retry`, { method: 'POST' }),
  createSession: (projectKey: string, workflowKey: string, body: WorkflowJson = {}) =>
    request<WorkflowSession>(`${workflow(projectKey, workflowKey)}/sessions`, { method: 'POST', body }),
  getSession: (id: string) => request<WorkflowSession>(`/workflow-sessions/${encodeURIComponent(id)}`),
  stopSession: (id: string) =>
    request<void>(`/workflow-sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  executeSession: (id: string, body: { execution_type: 'block' | 'run_all'; block_id?: string; code?: string }) =>
    request<WorkflowJson>(`/workflow-sessions/${encodeURIComponent(id)}/execute`, { method: 'POST', body }),
  createDeployment: (projectKey: string, body: { workflow_version_id: string; edge_id: string; model_version_id?: string; parameter_values?: WorkflowJson; secret_bindings?: WorkflowJson }) =>
    request<WorkflowDeployment>(`${project(projectKey)}/workflow-deployments`, { method: 'POST', body }),
  listDeployments: (projectKey: string) =>
    request<WorkflowDeployment[]>(`${project(projectKey)}/workflow-deployments`),
  upgradeDeployment: (projectKey: string, id: string, body: WorkflowJson = {}) =>
    request<WorkflowDeployment>(`${project(projectKey)}/workflow-deployments/${encodeURIComponent(id)}/upgrade`, { method: 'POST', body }),
  startDeployment: (projectKey: string, id: string) =>
    request<WorkflowDeployment>(`${project(projectKey)}/workflow-deployments/${encodeURIComponent(id)}/start`, { method: 'POST' }),
  stopDeployment: (projectKey: string, id: string) =>
    request<WorkflowDeployment>(`${project(projectKey)}/workflow-deployments/${encodeURIComponent(id)}/stop`, { method: 'POST' }),
  removeDeployment: (projectKey: string, id: string) =>
    request<void>(`${project(projectKey)}/workflow-deployments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listEdges: (projectKey: string) =>
    request<WorkflowEdge[]>(`${project(projectKey)}/edges`),
  // Every row here is a completed, trained model version — model_versions
  // rows are only ever created once a training job finishes successfully
  // (see ai-service's CreateModelVersion call site), so there is no
  // separate "succeeded" filter to apply.
  listModelVersions: (projectKey: string) =>
    request<ProjectModelVersion[]>(`${project(projectKey)}/models`),
  getEdge: (projectKey: string, edgeKey: string) =>
    request<WorkflowEdge>(`${project(projectKey)}/edges/${encodeURIComponent(edgeKey)}`),
  listEvents: (projectKey: string, options: { eventType?: string; cameraKey?: string; edgeKey?: string; limit?: number; offset?: number } = {}) => {
    const params = new URLSearchParams();
    if (options.eventType) params.set('event_type', options.eventType);
    if (options.cameraKey) params.set('camera_key', options.cameraKey);
    if (options.edgeKey) params.set('edge_key', options.edgeKey);
    if (options.limit) params.set('limit', String(options.limit));
    if (options.offset) params.set('offset', String(options.offset));
    const query = params.toString();
    return requestEnvelope<WorkflowEventPage>(`${project(projectKey)}/events${query ? `?${query}` : ''}`);
  },
  getEventCatalog: (projectKey: string) =>
    request<EventCatalogEntry[]>(`${project(projectKey)}/events/catalog`),
  listEventEvidence: (projectKey: string, eventId: string) =>
    request<EventEvidence[] | null>(`${project(projectKey)}/events/${encodeURIComponent(eventId)}/evidence`)
      .then((items) => Array.isArray(items) ? items : []),
  getEventCatalogFields: (projectKey: string, eventType: string, schemaVersion = 1) =>
    request<{ fields: EventField[] }>(
      `${project(projectKey)}/events/catalog/${encodeURIComponent(eventType)}/fields?schema_version=${schemaVersion}`,
    ),
  listDashboards: (projectKey: string) => request<ProjectDashboard[]>(`${project(projectKey)}/dashboards`),
  createDashboard: (projectKey: string, body: { name: string; description?: string; definition: DashboardDefinition }) =>
    request<ProjectDashboard>(`${project(projectKey)}/dashboards`, { method: 'POST', body }),
  updateDashboard: (projectKey: string, dashboardId: string, body: { name: string; description?: string; definition: DashboardDefinition }) =>
    request<ProjectDashboard>(`${project(projectKey)}/dashboards/${encodeURIComponent(dashboardId)}`, { method: 'PUT', body }),
  deleteDashboard: (projectKey: string, dashboardId: string) =>
    request<void>(`${project(projectKey)}/dashboards/${encodeURIComponent(dashboardId)}`, { method: 'DELETE' }),
  queryEventAnalytics: (projectKey: string, body: Record<string, unknown>) =>
    request<EventAnalyticsResult>(`${project(projectKey)}/events/analytics`, { method: 'POST', body }),
};
