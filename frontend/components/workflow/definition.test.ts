import assert from 'node:assert/strict';
import test from 'node:test';
import { generateQuickSetupCode, parseWorkflowDefinition, toApiWorkflowDefinition } from './definition';

test('generated hybrid workflow filters DeepStream zone-entry metadata', () => {
  const code = generateQuickSetupCode({
    cameraKey: 'camera-1',
    modelKey: 'model-1',
    eventKey: 'event-1',
    cameraConfig: { zones: [{ name: 'Stop Zone' }] },
  });
  assert.match(code, /def main\(event\):/);
  assert.match(code, /event\.camera_key != "camera-1"/);
  assert.match(code, /event\.zone_name != "Stop Zone"/);
  assert.match(code, /event\.transition != "entered"/);
  assert.match(code, /event_type="motortruck_entered_zone"/);
  assert.doesNotMatch(code, /camera\.capture|model\.predict|while True/);
});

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
    runtime: { backend: 'python', python_version: '3.12', packages: [] },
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
    runtime: { backend: 'python', python_version: '3.12', packages: [] },
  });

  const keys = parsed.nodes.map((node) => node.data.nodeKey).filter(Boolean);
  assert.deepEqual(keys, ['camera-1', 'camera-2']);
});

test('toApiWorkflowDefinition serializes the editor graph to the runtime contract', () => {
  const api = toApiWorkflowDefinition({
    schema_version: 1,
    nodes: [
      {
        id: 'main',
        type: 'main',
        position: { x: 0, y: 0 },
        data: { kind: 'main', label: 'Python Main' },
      },
      {
        id: 'camera-node',
        type: 'tool',
        position: { x: 0, y: 0 },
        data: {
          kind: 'tool',
          label: 'Camera',
          toolType: 'camera',
          nodeKey: 'camera-1',
          config: { connection_mode: 'edge_camera', edge_id: 'edge-1', camera_key: 'cam-1' },
        },
      },
    ],
    edges: [{ id: 'edge-1', source: 'main', target: 'camera-node' }],
    code_blocks: [{ id: 'block-1', name: 'Main', code: 'print("ok")' }],
    runtime: { backend: 'python', python_version: '3.12', packages: [] },
  });

  assert.equal(api.main_node_id, 'main');
  const nodes = api.nodes as Array<{ id: string; type: string; data: Record<string, unknown> }>;
  assert.equal(nodes[0].type, 'python_main');
  assert.deepEqual(nodes[0].data.blocks, [
    { id: 'block-1', order: 1, enabled: true, code: 'print("ok")' },
  ]);
  assert.equal(nodes[1].type, 'tool');
  assert.equal(nodes[1].data.toolType, 'camera');
  assert.equal(nodes[1].data.tool_key, 'camera-1');
  assert.deepEqual(api.edges, [{
    id: 'edge-1',
    source: 'camera-node',
    target: 'main',
    type: 'tool_binding',
    animated: false,
  }]);
});

test('parseWorkflowDefinition converts a persisted runtime definition back to editor nodes', () => {
  const parsed = parseWorkflowDefinition({
    schema_version: 1,
    main_node_id: 'main-1',
    nodes: [
      {
        id: 'main-1',
        type: 'python_main',
        position: { x: 0, y: 0 },
        data: {
          blocks: [{ id: 'block-1', order: 1, enabled: true, code: 'pass' }],
        },
      },
      {
        id: 'event-node',
        type: 'tool',
        position: { x: 0, y: 0 },
        data: { toolType: 'event', tool_key: 'event-1', config: {} },
      },
    ],
    edges: [{
      id: 'edge-1',
      source: 'event-node',
      target: 'main-1',
      type: 'tool_binding',
    }],
    runtime: { python_version: '3.12', packages: [] },
  } as never);

  assert.equal(parsed.nodes[0].type, 'main');
  assert.equal(parsed.nodes[0].data.kind, 'main');
  assert.equal(parsed.nodes[1].type, 'tool');
  assert.equal(parsed.nodes[1].data.nodeKey, 'event-1');
  assert.equal(parsed.code_blocks[0].code, 'pass');
  assert.equal(parsed.edges[0].type, undefined);
});
