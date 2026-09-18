export type JsonMap = Record<string, unknown>;

/**
 * Minimal persisted-graph shapes. The current Workflow UX is a linear
 * node-list + code editor (the React Flow canvas was removed upstream), but
 * `draft_json` still carries `nodes`/`edges` for the runtime contract, so
 * we keep just enough structure to round-trip them.
 */
export interface FlowNode<D = FlowData> {
  id: string;
  type?: string;
  position?: { x: number; y: number };
  deletable?: boolean;
  data: D;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  type?: string;
  animated?: boolean;
}

export interface JsonSchemaProperty {
  type?: string;
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
  minimum?: number;
  maximum?: number;
  secret_allowed?: boolean;
}

export interface JsonSchema {
  type?: string;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface ToolManifest {
  type: string;
  name?: string;
  display_name?: string;
  description?: string;
  category?: string;
  functions?: Array<{
    name: string;
    label?: string;
    signature?: string;
    description?: string;
    snippet?: string;
  }>;
  code_snippet?: string;
  default_config?: JsonMap;
  config_schema?: JsonSchema;
}

export interface CodeBlock {
  id: string;
  name: string;
  code: string;
}

export interface FlowData extends Record<string, unknown> {
  kind: "main" | "tool";
  label: string;
  toolType?: string;
  nodeKey?: string;
  tool_key?: string;
  blocks?: Array<{ id: string; name?: string; order: number; enabled: boolean; code: string }>;
  config?: JsonMap;
  configComplete?: boolean;
}

export interface WorkflowPackageDefinition {
  name: string;
  version: string;
  source: string;
  required_by?: string;
}

export interface WorkflowDefinition {
  schema_version: number;
  nodes: FlowNode<FlowData>[];
  edges: FlowEdge[];
  code_blocks: CodeBlock[];
  runtime: {
    backend: "python" | "deepstream";
    python_version: string;
    packages: WorkflowPackageDefinition[];
  };
  quickSetup?: { extraLogic?: string };
}
