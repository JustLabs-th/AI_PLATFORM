import React from 'react';
import { ToolManifest } from '../types';

export interface SecretBindingConfig {
  key: string;
  label: string;
  placeholder?: string;
  description?: string;
}

export interface ToolPropertyEditorProps {
  tool: ToolManifest;
  nodeKey: string;
  config: Record<string, any>;
  onChange: (newConfig: Record<string, any>) => void;
  errors: Record<string, string>;
  projectKey: string;
  edges?: Array<{ id: string; edge_key: string; display_name?: string; name?: string }>;
  edgeDetail?: any;
  isLoadingEdge?: boolean;
  workflowNodes?: any[];
  workflowEdges?: any[];
}

export interface ToolValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

export interface ToolDefinition {
  type: string;
  name: string;
  category: string;
  icon: string;
  defaultConfig: (toolKey: string) => Record<string, any>;
  validate: (config: Record<string, any>, schema?: any) => ToolValidationResult;
  normalizeConfig: (config: Record<string, any>, toolKey: string) => Record<string, any>;
  PropertyEditor: React.ComponentType<ToolPropertyEditorProps>;
  secretFields?: SecretBindingConfig[];
  snippetGenerator?: (fnName: string, toolKey: string, params?: Record<string, any>) => string;
}
