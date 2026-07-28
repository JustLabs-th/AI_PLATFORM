import assert from 'node:assert/strict';
import test from 'node:test';
import { parseWorkflowDefinition } from './definition';

test('parseWorkflowDefinition does not generate a nodeKey already used by an existing node', () => {
  const parsed = parseWorkflowDefinition({
    schema_version: 1,
    nodes: [
      {
        id: 'main',
        type: 'main',
        position: { x: 0, y: 0 },
        data: { kind: 'main', label: 'Python Main' },
      },
      {
        id: 'camera-existing',
        type: 'tool',
        position: { x: 0, y: 0 },
        data: { kind: 'tool', label: 'Camera 1', toolType: 'camera', nodeKey: 'camera-1' },
      },
      {
        id: 'camera-legacy',
        type: 'tool',
        position: { x: 0, y: 0 },
        data: { kind: 'tool', label: 'Camera 2', toolType: 'camera' },
      },
    ],
    edges: [],
    code_blocks: [],
    runtime: { python_version: '3.12', packages: [] },
  });

  const keys = parsed.nodes.map((node) => node.data.nodeKey).filter(Boolean);
  assert.deepEqual(keys, ['camera-1', 'camera-2']);
  assert.equal(new Set(keys).size, keys.length);
});

test('parseWorkflowDefinition repairs duplicate existing nodeKeys after preserving the first', () => {
  const parsed = parseWorkflowDefinition({
    schema_version: 1,
    nodes: [
      {
        id: 'main',
        type: 'main',
        position: { x: 0, y: 0 },
        data: { kind: 'main', label: 'Python Main' },
      },
      ...['a', 'b'].map((id) => ({
        id,
        type: 'tool',
        position: { x: 0, y: 0 },
        data: { kind: 'tool' as const, label: id, toolType: 'camera', nodeKey: 'camera-1' },
      })),
    ],
    edges: [],
    code_blocks: [],
    runtime: { python_version: '3.12', packages: [] },
  });

  const keys = parsed.nodes.map((node) => node.data.nodeKey).filter(Boolean);
  assert.deepEqual(keys, ['camera-1', 'camera-2']);
});
