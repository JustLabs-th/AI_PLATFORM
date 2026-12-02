import type { FlowData, FlowEdge, FlowNode, JsonMap, WorkflowDefinition } from "./types";
import { randomId } from "@/lib/uuid";

type Node<D> = FlowNode<D>;
type Edge = FlowEdge;

/**
 * Ported near-verbatim from `frontend/components/workflow/definition.ts` —
 * this is the canonical parse/serialize contract that save, validate,
 * publish and Edge execution all consume, so its migration/normalization
 * rules are load-bearing and must not be "cleaned up". Only framework-glue
 * (imports) changed. The editor UI around it is a fresh redesign.
 */

const LEGACY_STARTER_CODE =
  "# Connected tools are available in this workflow.\n\ndef main():\n    pass\n";

export const keyFromName = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

export const isCameraType = (type?: string) => Boolean(type?.toLowerCase().includes("camera"));

export const newWorkflowDefinition = (): WorkflowDefinition => ({
  schema_version: 2,
  nodes: [
    {
      id: "main",
      type: "main",
      position: { x: 440, y: 220 },
      deletable: false,
      data: { kind: "main", label: "Python Main" },
    },
  ],
  edges: [],
  runtime: { backend: "deepstream", python_version: "3.12", packages: [] },
  quickSetup: { extraLogic: "" },
  code_blocks: [
    {
      id: randomId(),
      name: "Getting started",
      code: [
        "# Start building your Workflow",
        "# 1. Add a Tool from the left palette",
        "# 2. Connect it to Python Main",
        "# 3. Use its functions in a code block",
        "",
      ].join("\n"),
    },
  ],
});

export const toApiWorkflowDefinition = (definition: WorkflowDefinition): JsonMap => {
  const mainNode = definition.nodes.find(
    (node) =>
      node.data?.kind === "main" ||
      node.id === "main" ||
      node.type === "main" ||
      node.type === "python_main"
  );
  const mainNodeId = mainNode?.id || "main";

  return {
    schema_version: Math.max(2, definition.schema_version || 1),
    main_node_id: mainNodeId,
    nodes: definition.nodes.map((node) => {
      const isMain =
        node.id === mainNodeId ||
        node.data?.kind === "main" ||
        node.type === "main" ||
        node.type === "python_main";
      if (isMain) {
        return {
          ...node,
          type: "python_main",
          data: {
            ...node.data,
            kind: "main",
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
        type: "tool",
        data: { ...node.data, kind: "tool", tool_key: toolKey, nodeKey: toolKey },
      };
    }),
    // The backend requires an edge {source: <tool node id>, target: main}
    // for every tool node, or it rejects the whole definition with
    // "tool node is not connected to the main node" (ai-service
    // workflow_handler.go's `unconnected_tool` check) — a real, load-bearing
    // requirement carried over unchanged from the canvas era. But the
    // current node-list UX (React Flow canvas removed upstream) has no way
    // for the author to *draw* that edge anymore, and conceptually doesn't
    // need one: in a flat list, every configured tool node already implies
    // "wired to main". Synthesize the missing edges here rather than
    // leaving every newly-added node unpublishable — preserving any edges
    // that already exist (e.g. carried forward from a workflow drawn on the
    // old canvas) untouched.
    edges: (() => {
      // Removing a node (useWorkflowEditor.removeNode) leaves its edges behind. An edge whose endpoint is no
      // longer a node would make the backend reject the whole draft ("edge source must be a tool node"), so
      // drop any edge that does not connect two existing nodes.
      const nodeIds = new Set(definition.nodes.map((node) => node.id));
      const liveEdges = definition.edges.filter(
        (edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target)
      );
      const normalizedExisting = liveEdges.map((edge) => {
        const sourceIsMain = edge.source === mainNodeId;
        const targetIsMain = edge.target === mainNodeId;
        return {
          ...edge,
          source: sourceIsMain && !targetIsMain ? edge.target : edge.source,
          target: sourceIsMain && !targetIsMain ? mainNodeId : edge.target,
          type: "tool_binding",
          animated: false,
        };
      });
      const wiredSources = new Set(normalizedExisting.map((edge) => edge.source));
      const syntheticEdges = definition.nodes
        .filter((node) => node.id !== mainNodeId && node.data?.kind !== "main")
        .filter((node) => !wiredSources.has(node.id))
        .map((node) => ({
          id: `edge-${node.id}-${mainNodeId}`,
          source: node.id,
          target: mainNodeId,
          type: "tool_binding",
          animated: false,
        }));
      return [...normalizedExisting, ...syntheticEdges];
    })(),
    runtime: definition.runtime,
    quick_setup: { extra_logic: definition.quickSetup?.extraLogic || "" },
  };
};

interface RawParsed {
  nodes?: unknown;
  edges?: unknown;
  main_node_id?: string;
  schema_version?: unknown;
  code_blocks?: Array<{ id?: string; code: string }>;
  runtime?: { backend?: string; python_version?: unknown; packages?: unknown };
  quick_setup?: { extra_logic?: unknown };
}

export const parseWorkflowDefinition = (value: unknown): WorkflowDefinition => {
  try {
    const parsed = (typeof value === "string" ? JSON.parse(value) : value) as RawParsed | null;
    if (!parsed || !Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
      return newWorkflowDefinition();
    }
    const rawNodes = parsed.nodes as Node<FlowData>[];
    const rawEdges = parsed.edges as Edge[];

    const hasMain = rawNodes.some(
      (node) =>
        node.data?.kind === "main" ||
        node.id === parsed.main_node_id ||
        node.id === "main" ||
        node.type === "python_main"
    );
    const sourceNodes: Node<FlowData>[] = hasMain
      ? rawNodes
      : [...newWorkflowDefinition().nodes, ...rawNodes];
    const usedKeys = new Set(
      sourceNodes.map((node) => String(node.data?.nodeKey || "").trim()).filter(Boolean)
    );
    const preservedKeys = new Set<string>();
    const normalizedNodes = sourceNodes.map((node) => {
      const isMainNode =
        node.data?.kind === "main" ||
        node.id === parsed.main_node_id ||
        node.id === "main" ||
        node.type === "main" ||
        node.type === "python_main";
      if (isMainNode) {
        return {
          ...node,
          type: "main",
          deletable: false,
          data: { ...node.data, kind: "main" as const, label: node.data?.label || "Python Main" },
        };
      }
      const toolType = String(
        node.data?.toolType || (node.type !== "tool" ? node.type : "") || "tool"
      );
      const toolData: FlowData = {
        ...node.data,
        kind: "tool",
        toolType,
        nodeKey: String(node.data?.nodeKey || node.data?.tool_key || "").trim(),
      };
      const normalizedToolNode = { ...node, type: "tool", data: toolData };
      const existingKey = toolData.nodeKey;
      if (existingKey && !preservedKeys.has(existingKey)) {
        preservedKeys.add(existingKey);
        return normalizedToolNode;
      }
      const prefix = keyFromName(toolType) || "tool";
      let sequence = 1;
      while (usedKeys.has(`${prefix}-${sequence}`)) sequence += 1;
      const nodeKey = `${prefix}-${sequence}`;
      usedKeys.add(nodeKey);
      return { ...normalizedToolNode, data: { ...toolData, nodeKey } };
    });

    const starter = newWorkflowDefinition().code_blocks;
    const persistedMain = rawNodes.find(
      (node) =>
        node.id === parsed.main_node_id ||
        node.type === "python_main" ||
        node.data?.kind === "main"
    );
    const persistedBlocks = Array.isArray(persistedMain?.data?.blocks)
      ? [...persistedMain.data.blocks]
          .sort((a, b) => Number(a.order) - Number(b.order))
          .filter((block) => block.enabled !== false)
          .map((block) => ({ id: block.id, name: block.name || `Block ${block.order}`, code: block.code }))
      : [];
    const sourceBlocks =
      Array.isArray(parsed.code_blocks) && parsed.code_blocks.length
        ? parsed.code_blocks
        : persistedBlocks;
    const migratedSource = sourceBlocks.length
      ? sourceBlocks.map((block: { code: string }) => block.code).join("\n\n")
      : starter[0].code;
    const codeBlocks = [
      {
        id: sourceBlocks[0]?.id || starter[0].id,
        name: "main.py",
        code: migratedSource === LEGACY_STARTER_CODE ? starter[0].code : migratedSource,
      },
    ];

    const runtime = parsed.runtime;
    const isVision =
      normalizedNodes.some((n) => n.data?.toolType === "camera" || n.data?.toolType === "cameras") &&
      normalizedNodes.some((n) => n.data?.toolType === "model");

    return {
      schema_version: Number(parsed.schema_version) || 1,
      nodes: normalizedNodes,
      edges: rawEdges.map((edge) => {
        const sourceIsMain = edge.source === parsed.main_node_id;
        return {
          ...edge,
          source: sourceIsMain ? edge.target : edge.source,
          target: sourceIsMain ? String(parsed.main_node_id) : edge.target,
          type: undefined,
          animated: true,
        };
      }),
      code_blocks: codeBlocks,
      runtime: isVision
        ? {
            backend: "deepstream",
            python_version: String(runtime?.python_version || "3.12"),
            packages: [],
          }
        : runtime && typeof runtime === "object"
          ? {
              backend: runtime.backend === "deepstream" ? "deepstream" : "python",
              python_version: String(runtime.python_version || "3.12"),
              packages: Array.isArray(runtime.packages) ? runtime.packages : [],
            }
          : { backend: "python", python_version: "3.12", packages: [] },
      quickSetup: { extraLogic: String(parsed.quick_setup?.extra_logic || "") },
    };
  } catch {
    return newWorkflowDefinition();
  }
};
