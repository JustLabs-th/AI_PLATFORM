'use client';

import { useCallback, useMemo, useRef, useState } from 'react';
import type { Node } from '@xyflow/react';
import { workflowApi } from '@/lib/workflowApi';
import { generateQuickSetupCode, isCameraType } from '@/components/workflow/definition';
import type { CodeBlock, FlowData, ToolManifest, Workflow } from '@/components/workflow/types';

// Owns the "Generate Code" tab's Python-notebook state: the code blocks
// themselves, the active/selected block, the extra-logic free-text field,
// and the LLM-backed generate/fallback flow. Split out of WorkflowTab.tsx
// because blocks feed runtimeDefinition/save/publish (owned by
// WorkflowTab.tsx), so the state stays lifted here rather than pushed into
// the tab component itself.
export function useWorkflowNotebook(params: {
  projectKey: string;
  selected: Workflow | null;
  nodes: Node<FlowData>[];
  blocks: CodeBlock[];
  setBlocks: React.Dispatch<React.SetStateAction<CodeBlock[]>>;
  // Owned by WorkflowTab.tsx (feeds editorDefinition/save, and is set
  // directly — not dirty-marked — when a workflow is first opened), so this
  // hook receives it as a value/raw-setter pair rather than owning it,
  // matching the blocks/setBlocks pattern above.
  quickSetupExtraLogic: string;
  setQuickSetupExtraLogicRaw: (value: string) => void;
  setDirty: (dirty: boolean) => void;
}) {
  const { projectKey, selected, nodes, blocks, setBlocks, quickSetupExtraLogic, setQuickSetupExtraLogicRaw, setDirty } = params;

  const [activeBlockId, setActiveBlockId] = useState('');
  const [quickSetupSource, setQuickSetupSource] = useState<'llm' | 'fallback' | null>(null);
  const [quickSetupGenerating, setQuickSetupGenerating] = useState(false);
  const [showConnectedFunctions, setShowConnectedFunctions] = useState(false);
  const quickSetupRequestId = useRef(0);

  const connectedToolNodes = useMemo(
    () => nodes.filter((node) => node.data.kind === 'tool'),
    [nodes],
  );

  const insertSnippet = useCallback((snippet: string) => {
    const targetId = activeBlockId || blocks[0]?.id;
    if (!targetId) return;
    setBlocks((current) => current.map((block) => {
      if (block.id !== targetId) return block;
      const separator = block.code && !block.code.endsWith('\n') ? '\n' : '';
      return { ...block, code: `${block.code}${separator}${snippet}\n` };
    }));
    setActiveBlockId(targetId);
    setDirty(true);
  }, [activeBlockId, blocks, setBlocks, setDirty]);

  const insertToolFunction = useCallback((
    node: Node<FlowData>,
    tool: ToolManifest,
    fn: NonNullable<ToolManifest['functions']>[number],
  ) => {
    const nodeKey = node.data.nodeKey || node.id;
    const snippet = (fn.snippet || `${tool.type}.${fn.name}()`)
      .replaceAll('{{tool_key}}', nodeKey)
      .replaceAll('{{node_key}}', nodeKey);
    insertSnippet(snippet);
  }, [insertSnippet]);

  const setQuickSetupExtraLogic = useCallback((value: string) => {
    setQuickSetupExtraLogicRaw(value);
    setDirty(true);
  }, [setQuickSetupExtraLogicRaw, setDirty]);

  const quickSetupCameraNode = useMemo(
    () => nodes.find((node) => node.data.kind === 'tool' && isCameraType(node.data.toolType)),
    [nodes],
  );
  const quickSetupModelNode = useMemo(
    () => nodes.find((node) => node.data.kind === 'tool' && node.data.toolType === 'model'),
    [nodes],
  );
  const quickSetupEventNode = useMemo(
    () => nodes.find((node) => node.data.kind === 'tool' && node.data.toolType === 'event'),
    [nodes],
  );
  const quickSetupCameraConfig = quickSetupCameraNode?.data.config;
  const quickSetupZones = useMemo(() => {
    const zones = quickSetupCameraConfig?.zones;
    return Array.isArray(zones)
      ? zones.map((zone: any) => ({ name: String(zone?.name || '') })).filter((zone) => zone.name)
      : [];
  }, [quickSetupCameraConfig]);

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
  }, [setBlocks, setDirty]);

  const generateQuickSetupCodeNow = useCallback(() => {
    if (!selected) return;
    // Vehicle zone-entry is deterministic and stateful (track transition,
    // not one event per frame). Keep this safety-critical first use case out
    // of the older count-per-frame LLM grammar until that validator grows a
    // dedicated zone_entries contract.
    if (quickSetupCameraNode && quickSetupModelNode && quickSetupEventNode
      && quickSetupZones.length === 1 && !quickSetupExtraLogic.trim()) {
      applyQuickSetupCode(
        generateQuickSetupCode({
          cameraKey: quickSetupCameraNode.data.nodeKey,
          modelKey: quickSetupModelNode.data.nodeKey,
          eventKey: quickSetupEventNode.data.nodeKey,
          cameraConfig: quickSetupCameraConfig,
        }),
        'fallback',
      );
      return;
    }
    const requestId = ++quickSetupRequestId.current;
    setQuickSetupGenerating(true);
    workflowApi.generateQuickSetupCode(projectKey, selected.workflow_key, quickSetupZones, quickSetupExtraLogic)
      .then((result) => {
        if (quickSetupRequestId.current !== requestId) return;
        applyQuickSetupCode(result.code, 'llm');
      })
      .catch(() => {
        if (quickSetupRequestId.current !== requestId) return;
        applyQuickSetupCode(
          generateQuickSetupCode({
            cameraKey: quickSetupCameraNode?.data.nodeKey,
            modelKey: quickSetupModelNode?.data.nodeKey,
            eventKey: quickSetupEventNode?.data.nodeKey,
            cameraConfig: quickSetupCameraConfig,
          }),
          'fallback',
        );
      })
      .finally(() => {
        if (quickSetupRequestId.current === requestId) setQuickSetupGenerating(false);
      });
  }, [
    selected, projectKey, quickSetupZones, quickSetupExtraLogic, quickSetupCameraConfig,
    quickSetupCameraNode, quickSetupModelNode, quickSetupEventNode, applyQuickSetupCode,
  ]);

  return {
    blocks,
    setBlocks,
    activeBlockId,
    setActiveBlockId,
    connectedToolNodes,
    insertToolFunction,
    insertSnippet,
    quickSetupExtraLogic,
    setQuickSetupExtraLogic,
    quickSetupSource,
    quickSetupGenerating,
    showConnectedFunctions,
    setShowConnectedFunctions,
    generateQuickSetupCodeNow,
  };
}
