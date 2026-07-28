import type { Node } from '@xyflow/react';
import type { FlowData, Workflow, WorkflowDefinition } from './types';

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

export const parseWorkflowDefinition = (
  value: Workflow['draft_json'],
): WorkflowDefinition => {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
      return newWorkflowDefinition();
    }

    const hasMain = parsed.nodes.some(
      (node: Node<FlowData>) => node.data?.kind === 'main' || node.id === 'main',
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
      const isMainNode = node.data?.kind === 'main' || node.id === 'main' || node.type === 'main';
      if (isMainNode) {
        return { ...node, deletable: false };
      }
      if (node.data?.kind !== 'tool') return node;
      const existingKey = String(node.data.nodeKey || '').trim();
      if (existingKey && !preservedKeys.has(existingKey)) {
        preservedKeys.add(existingKey);
        return node;
      }
      const type = node.data.toolType || 'tool';
      const prefix = keyFromName(type) || 'tool';
      let sequence = 1;
      while (usedKeys.has(`${prefix}-${sequence}`)) sequence += 1;
      const nodeKey = `${prefix}-${sequence}`;
      usedKeys.add(nodeKey);
      return {
        ...node,
        data: {
          ...node.data,
          nodeKey,
        },
      };
    });
    const starter = newWorkflowDefinition().code_blocks;
    const codeBlocks = Array.isArray(parsed.code_blocks) && parsed.code_blocks.length
      ? parsed.code_blocks.map((block: { id: string; name: string; code: string }) =>
        block.code === LEGACY_STARTER_CODE
          ? { ...block, name: 'Getting started', code: starter[0].code }
          : block)
      : starter;

    return {
      schema_version: Number(parsed.schema_version) || 1,
      nodes: normalizedNodes,
      edges: parsed.edges,
      code_blocks: codeBlocks,
      runtime: parsed.runtime && typeof parsed.runtime === 'object'
        ? {
          python_version: String(parsed.runtime.python_version || '3.12'),
          packages: Array.isArray(parsed.runtime.packages) ? parsed.runtime.packages : [],
        }
        : { python_version: '3.12', packages: [] },
    };
  } catch {
    return newWorkflowDefinition();
  }
};
