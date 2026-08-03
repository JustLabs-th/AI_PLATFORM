import type { Node } from '@xyflow/react';
import type { FlowData, JsonMap, Workflow, WorkflowDefinition } from './types';

const LEGACY_STARTER_CODE =
  '# Connected tools are available in this workflow.\n\ndef main():\n    pass\n';

export const keyFromName = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');

// Deterministic fallback for the Generate Code tab's Camera -> Model ->
// Event pipeline. WorkflowTab.tsx asks the backend's LLM-backed
// quick-setup/generate-code endpoint first; this template only runs when
// that request fails for any reason (not configured, unreachable, or
// output that failed the backend's own validator), so it never blocks
// someone configuring a camera on the LLM being available. Node keys are
// passed in rather than assumed, since nodes are no longer fixed to
// "camera-1"/"model-1"/"event-output-1" — falls back to those defaults only
// when the corresponding node doesn't exist yet.
// Only auto-inserts a zone filter when exactly one zone is configured;
// multiple zones are left for manual editing.
// Wrapped in an infinite loop — edge-agent's process supervisor treats a
// normal (zero-error) exit as "stopped" and does NOT auto-relaunch it (only
// crashes get retried), so a vision pipeline that captures once and exits
// never processes a second frame. Continuous per-frame processing has to
// come from the script itself; the supervisor's job is keeping a
// long-running process alive, not looping a one-shot one. The sleep keeps a
// dropped/misconfigured camera from spinning the loop (and reconnecting
// RTSP) as fast as possible. No `import tools`/`import time` here — the
// bootstrap script's own header (edge-agent's workflow_source.go) already
// imports both for every workflow.
export const generateQuickSetupCode = (params: {
  cameraKey?: string;
  modelKey?: string;
  eventKey?: string;
  cameraConfig?: Record<string, any>;
}): string => {
  const cameraKey = params.cameraKey || 'camera-1';
  const modelKey = params.modelKey || 'model-1';
  const eventKey = params.eventKey || 'event-output-1';
  const zones = Array.isArray(params.cameraConfig?.zones) ? params.cameraConfig!.zones : [];
  const bodyLines = [
    `frame = tools.camera.capture(${JSON.stringify(cameraKey)})`,
    `result = tools.model.predict(${JSON.stringify(modelKey)}, frame)`,
    'detections = result.get("detections", [])',
  ];
  if (zones.length === 1 && zones[0]?.name) {
    bodyLines.push(`detections = tools.camera.filter_by_zone(${JSON.stringify(cameraKey)}, ${JSON.stringify(zones[0].name)}, detections)`);
  }
  bodyLines.push(
    `event_id = tools.event.emit(${JSON.stringify(eventKey)}, {"detections": detections})`,
    'print("emitted", event_id, "detections:", len(detections), flush=True)',
    'time.sleep(1.0)',
  );
  const lines = [
    'while True:',
    ...bodyLines.map((line) => `    ${line}`),
  ];
  return lines.join('\n') + '\n';
};

export const isCameraType = (type?: string) =>
  Boolean(type?.toLowerCase().includes('camera'));

export const newWorkflowDefinition = (): WorkflowDefinition => ({
  schema_version: 1,
  nodes: [
    {
      id: 'main',
      type: 'main',
      position: { x: 440, y: 220 },
      deletable: false,
      data: { kind: 'main', label: 'Python Main' },
    },
  ],
  edges: [],
  runtime: { python_version: '3.12', packages: [] },
  quickSetup: { extraLogic: '' },
  code_blocks: [
    {
      id: crypto.randomUUID(),
      name: 'Getting started',
      code: [
        '# เริ่มสร้าง Workflow',
        '# 1. เพิ่ม Tool จากแถบด้านซ้าย',
        '# 2. เชื่อม Tool เข้ากับ Python Main',
        '# 3. กด Function ที่ต้องการเพื่อเพิ่มคำสั่งลงใน block นี้',
        '',
      ].join('\n'),
    },
  ],
});

// The editor keeps React Flow concerns (generic "main"/"tool" node types,
// positions, animation) separate from the persisted runtime contract. Save,
// validate, publish and Edge execution all consume this canonical shape.
export const toApiWorkflowDefinition = (
  definition: WorkflowDefinition,
): JsonMap => {
  const mainNode = definition.nodes.find(
    (node) =>
      node.data?.kind === 'main' ||
      node.id === 'main' ||
      node.type === 'main' ||
      node.type === 'python_main',
  );
  const mainNodeId = mainNode?.id || 'main';

  return {
    schema_version: definition.schema_version || 1,
    main_node_id: mainNodeId,
    nodes: definition.nodes.map((node) => {
      const isMain =
        node.id === mainNodeId ||
        node.data?.kind === 'main' ||
        node.type === 'main' ||
        node.type === 'python_main';
      if (isMain) {
        return {
          ...node,
          type: 'python_main',
          data: {
            ...node.data,
            kind: 'main',
            blocks: definition.code_blocks.map((block, index) => ({
              id: block.id,
              order: index + 1,
              enabled: true,
              code: block.code,
            })),
          },
        };
      }

      const toolKey = String(node.data?.nodeKey || node.data?.tool_key || node.id);
      return {
        ...node,
        type: 'tool',
        data: {
          ...node.data,
          kind: 'tool',
          tool_key: toolKey,
          nodeKey: toolKey,
        },
      };
    }),
    edges: definition.edges.map((edge) => {
      const sourceIsMain = edge.source === mainNodeId;
      const targetIsMain = edge.target === mainNodeId;
      return {
        ...edge,
        source: sourceIsMain && !targetIsMain ? edge.target : edge.source,
        target: sourceIsMain && !targetIsMain ? mainNodeId : edge.target,
        type: 'tool_binding',
        animated: false,
      };
    }),
    runtime: definition.runtime,
    quick_setup: { extra_logic: definition.quickSetup?.extraLogic || '' },
  };
};

export const parseWorkflowDefinition = (
  value: Workflow['draft_json'],
): WorkflowDefinition => {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
      return newWorkflowDefinition();
    }

    const hasMain = parsed.nodes.some(
      (node: Node<FlowData>) =>
        node.data?.kind === 'main' ||
        node.id === parsed.main_node_id ||
        node.id === 'main' ||
        node.type === 'python_main',
    );
    const sourceNodes: Node<FlowData>[] = hasMain
      ? parsed.nodes
      : [...newWorkflowDefinition().nodes, ...parsed.nodes];
    const usedKeys = new Set(
      sourceNodes
        .map((node) => String(node.data?.nodeKey || '').trim())
        .filter(Boolean),
    );
    const preservedKeys = new Set<string>();
    const normalizedNodes = sourceNodes.map((node) => {
      const isMainNode =
        node.data?.kind === 'main' ||
        node.id === parsed.main_node_id ||
        node.id === 'main' ||
        node.type === 'main' ||
        node.type === 'python_main';
      if (isMainNode) {
        return {
          ...node,
          type: 'main',
          deletable: false,
          data: { ...node.data, kind: 'main' as const, label: node.data?.label || 'Python Main' },
        };
      }
      const toolType = String(node.data?.toolType || (node.type !== 'tool' ? node.type : '') || 'tool');
      const toolData = {
        ...node.data,
        kind: 'tool' as const,
        toolType,
        nodeKey: String(node.data?.nodeKey || node.data?.tool_key || '').trim(),
      };
      const normalizedToolNode = { ...node, type: 'tool', data: toolData };
      const existingKey = toolData.nodeKey;
      if (existingKey && !preservedKeys.has(existingKey)) {
        preservedKeys.add(existingKey);
        return normalizedToolNode;
      }
      const type = toolType;
      const prefix = keyFromName(type) || 'tool';
      let sequence = 1;
      while (usedKeys.has(`${prefix}-${sequence}`)) sequence += 1;
      const nodeKey = `${prefix}-${sequence}`;
      usedKeys.add(nodeKey);
      return {
        ...normalizedToolNode,
        data: {
          ...toolData,
          nodeKey,
        },
      };
    });
    const starter = newWorkflowDefinition().code_blocks;
    const persistedMain = parsed.nodes.find(
      (node: Node<FlowData>) =>
        node.id === parsed.main_node_id || node.type === 'python_main' || node.data?.kind === 'main',
    );
    const persistedBlocks = Array.isArray(persistedMain?.data?.blocks)
      ? [...persistedMain.data.blocks]
        .sort((a, b) => Number(a.order) - Number(b.order))
        .filter((block) => block.enabled !== false)
        .map((block) => ({ id: block.id, name: block.name || `Block ${block.order}`, code: block.code }))
      : [];
    const sourceBlocks = Array.isArray(parsed.code_blocks) && parsed.code_blocks.length
      ? parsed.code_blocks
      : persistedBlocks;
    const codeBlocks = sourceBlocks.length
      ? sourceBlocks.map((block: { id: string; name: string; code: string }) =>
        block.code === LEGACY_STARTER_CODE
          ? { ...block, name: 'Getting started', code: starter[0].code }
          : block)
      : starter;

    return {
      schema_version: Number(parsed.schema_version) || 1,
      nodes: normalizedNodes,
      edges: parsed.edges.map((edge: { source: string; target: string }) => {
        const sourceIsMain = edge.source === parsed.main_node_id;
        return {
          ...edge,
          source: sourceIsMain ? edge.target : edge.source,
          target: sourceIsMain ? parsed.main_node_id : edge.target,
          type: undefined,
          animated: true,
        };
      }),
      code_blocks: codeBlocks,
      runtime: parsed.runtime && typeof parsed.runtime === 'object'
        ? {
          python_version: String(parsed.runtime.python_version || '3.12'),
          packages: Array.isArray(parsed.runtime.packages) ? parsed.runtime.packages : [],
        }
        : { python_version: '3.12', packages: [] },
      quickSetup: { extraLogic: String(parsed.quick_setup?.extra_logic || '') },
    };
  } catch {
    return newWorkflowDefinition();
  }
};
