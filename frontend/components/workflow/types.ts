import type { Edge, Node } from '@xyflow/react';

export type JsonMap = Record<string, unknown>;

export interface JsonSchemaProperty {
  type?: string;
  title?: string;
  description?: string;
  default?: unknown;
  enum?: unknown[];
}

export interface JsonSchema {
  type?: string;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
}

export interface Workflow {
  id: string;
  project_id?: string;
  workflow_key: string;
  name: string;
  description?: string;
  status?: string;
  draft_json?: WorkflowDefinition | string | null;
  updated_at?: string;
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
  kind: 'main' | 'tool';
  label: string;
  toolType?: string;
  nodeKey?: string;
  tool_key?: string;
  blocks?: Array<{
    id: string;
    name?: string;
    order: number;
    enabled: boolean;
    code: string;
  }>;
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
  nodes: Node<FlowData>[];
  edges: Edge[];
  code_blocks: CodeBlock[];
  runtime: {
    backend: 'python' | 'deepstream';
    python_version: string;
    packages: WorkflowPackageDefinition[];
  };
  quickSetup?: {
    extraLogic?: string;
  };
}
