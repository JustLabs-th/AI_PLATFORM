"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getWorkflow,
  listWorkflowTools,
  saveWorkflowDraft,
  validateWorkflowDefinition,
} from "@/lib/workflowApi";
import {
  keyFromName,
  newWorkflowDefinition,
  parseWorkflowDefinition,
  toApiWorkflowDefinition,
} from "@/lib/workflowEditor/definition";
import type {
  FlowNode,
  FlowData,
  ToolManifest,
  WorkflowDefinition,
} from "@/lib/workflowEditor/types";
import { withConfigDefaults } from "@/lib/workflowEditor/configDefaults";
import { randomId } from "@/lib/uuid";
import {
  emptyHistory,
  recordEdit,
  redoEdit,
  undoEdit,
  type EditHistory,
} from "@/lib/workflowEditor/editHistory";

const SEED_TYPES = ["camera", "model", "event"] as const;
/** A workflow that has an Edge gets one Cameras node (ADR 012) instead of a Camera node. */
const SEED_TYPES_WITH_EDGE = ["cameras", "model", "event"] as const;

/** What undo/redo restores: everything the author edits in this editor. */
interface EditSnapshot {
  nodes: FlowNode<FlowData>[];
  codeSource: string;
  extraLogic: string;
}

type DefinitionRest = Pick<WorkflowDefinition, "schema_version" | "edges" | "runtime">;

/** The serialized draft (`toApiWorkflowDefinition`) with the parts this hook reads typed. */
interface ApiDefinition {
  nodes: Array<{ id: string } & Record<string, unknown>>;
  edges: Array<{ id: string; source: string; target: string } & Record<string, unknown>>;
  [key: string]: unknown;
}

function buildDefinition(
  rest: DefinitionRest,
  blockId: string,
  nodes: FlowNode<FlowData>[],
  code: string,
  extraLogic: string
): ApiDefinition {
  return toApiWorkflowDefinition({
    schema_version: rest.schema_version,
    nodes,
    edges: rest.edges,
    runtime: rest.runtime,
    code_blocks: [{ id: blockId, name: "main.py", code }],
    quickSetup: { extraLogic },
  } as WorkflowDefinition) as unknown as ApiDefinition;
}

function isConfigComplete(config: Record<string, unknown> | undefined, tool?: ToolManifest): boolean {
  const required = tool?.config_schema?.required ?? [];
  if (required.length === 0) return true;
  return required.every((k) => {
    const v = config?.[k];
    return v !== undefined && v !== null && v !== "";
  });
}

/** Backend validation messages grouped by the node they belong to. */
function errorsByNode(errors: unknown[] | undefined): Record<string, string[]> {
  const byNode: Record<string, string[]> = {};
  for (const item of errors ?? []) {
    if (!item || typeof item !== "object") continue;
    const issue = item as { node_id?: string | null; field?: string; message?: string };
    if (!issue.node_id) continue;
    const text = [issue.field?.replace(/^data\.config\./, ""), issue.message].filter(Boolean).join(": ");
    // The backend names the Camera nodes it expands from a Cameras node "<cameras node id>:<node key>":
    // show the problem on the Cameras node and say which camera it is about.
    const [nodeId, cameraNodeKey] = issue.node_id.split(":");
    (byNode[nodeId] ??= []).push(cameraNodeKey ? `${cameraNodeKey}: ${text}` : text);
  }
  return byNode;
}

/**
 * State for the Workflow editor. The upstream UX (since the July 2026
 * "replace canvas with Quick Setup" change) is a **linear node list + one
 * Python file**, not a graph — so this owns a node list (Camera / Model /
 * Event seeded if absent), each node's config, the single `main.py`
 * source, and Save (`PUT .../draft`, optimistic lock). Packages / edges in
 * `draft_json` round-trip untouched.
 *
 * `dirty` and per-node unsaved state are derived by comparing the current
 * definition with the last saved one, so a node can be saved on its own
 * (`saveNode`) without saving other nodes' edits. The saved draft is checked
 * with the same backend validator Deploy uses, per node.
 */
export function useWorkflowEditor(projectKey: string, workflowKey: string) {
  const [tools, setTools] = useState<ToolManifest[]>([]);
  const [name, setName] = useState(workflowKey);
  // The one Edge this workflow runs on; null for a workflow made before the one-Edge rule.
  const [edgeId, setEdgeId] = useState<string | null>(null);
  const [nodes, setNodes] = useState<FlowNode<FlowData>[]>([]);
  const [codeSource, setCodeSourceState] = useState("");
  const [extraLogic, setExtraLogic] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingNodeId, setSavingNodeId] = useState<string | null>(null);
  const [savedDefinition, setSavedDefinition] = useState<ApiDefinition | null>(null);
  const [nodeErrors, setNodeErrors] = useState<Record<string, string[]>>({});
  const [validated, setValidated] = useState(false);
  const [history, setHistory] = useState<EditHistory<EditSnapshot>>(emptyHistory);

  // Packages UI was removed (2026-09-15, "packages เอาออก เราไม่ได้ใช้แล้ว") —
  // `runtime` (including its `packages` mirror) round-trips through
  // draft_json untouched, so it stays in the same ref as schema_version/edges
  // rather than real state now that nothing mutates it from the UI.
  const [rest, setRest] = useState<DefinitionRest>(() => ({
    schema_version: 2,
    edges: [],
    runtime: newWorkflowDefinition().runtime,
  }));
  const [blockId, setBlockId] = useState(() => newWorkflowDefinition().code_blocks[0].id);
  const updatedAtRef = useRef<string | undefined>(undefined);
  const validationRequest = useRef(0);
  const toolByType = useMemo(() => new Map(tools.map((t) => [t.type, t])), [tools]);

  // Latest editable state, read by `checkpoint` from event handlers so the
  // mutators below stay stable instead of depending on every edit.
  const latestRef = useRef<EditSnapshot>({ nodes, codeSource, extraLogic });
  useEffect(() => {
    latestRef.current = { nodes, codeSource, extraLogic };
  }, [nodes, codeSource, extraLogic]);

  // Call before an edit; `key` groups a burst of the same edit into one undo step.
  const checkpoint = useCallback((key: string) => {
    const before = latestRef.current;
    setHistory((h) => recordEdit(h, before, key, Date.now()));
  }, []);

  const withCompleteness = useCallback(
    (n: FlowNode<FlowData>, byType: Map<string, ToolManifest>): FlowNode<FlowData> =>
      n.data.kind === "tool"
        ? {
            ...n,
            data: {
              ...n.data,
              configComplete: isConfigComplete(
                n.data.config as Record<string, unknown> | undefined,
                byType.get(n.data.toolType ?? "")
              ),
            },
          }
        : n,
    []
  );

  // Checks a saved draft with the backend validator; a failed request just
  // leaves nodes unchecked rather than reporting them valid.
  const validateSaved = useCallback(
    async (definition: ApiDefinition) => {
      const id = ++validationRequest.current;
      try {
        const result = await validateWorkflowDefinition(projectKey, workflowKey, definition);
        if (id !== validationRequest.current) return;
        setNodeErrors(errorsByNode(result.errors));
        setValidated(true);
      } catch {
        if (id === validationRequest.current) setValidated(false);
      }
    },
    [projectKey, workflowKey]
  );

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(async () => {
      setLoading(true);
      setError(null);
      try {
        const wf = await getWorkflow(projectKey, workflowKey);
        // The tool registry is what makes node config visible — if it fails,
        // say so instead of showing empty accordions.
        let toolList: ToolManifest[] = [];
        try {
          toolList = await listWorkflowTools();
        } catch (te) {
          if (!cancelled) {
            setError(
              `Couldn't load the tool registry — node config is hidden. ${te instanceof Error ? te.message : ""}`
            );
          }
        }
        if (cancelled) return;
        // `config_schema` can arrive as a JSON string from the gateway; normalize.
        toolList = toolList.map((t) => ({
          ...t,
          config_schema:
            typeof t.config_schema === "string"
              ? (() => {
                  try {
                    return JSON.parse(t.config_schema as unknown as string);
                  } catch {
                    return undefined;
                  }
                })()
              : t.config_schema,
        }));
        const byType = new Map(toolList.map((t) => [t.type, t]));
        const def = parseWorkflowDefinition(wf.draft_json);

        // Seed the Camera(s) -> Model -> Event trio if this workflow has none.
        let seeded = def.nodes;
        const usedKeys = new Set(
          seeded.map((n) => String(n.data?.nodeKey || "")).filter(Boolean)
        );
        for (const type of wf.edge_id ? SEED_TYPES_WITH_EDGE : SEED_TYPES) {
          if (seeded.some((n) => n.data.toolType === type)) continue;
          // A workflow that still has plain Camera nodes is not given a second kind of camera node.
          if (type === "cameras" && seeded.some((n) => n.data.toolType === "camera")) continue;
          const tool = byType.get(type);
          if (!tool) continue;
          let seq = 1;
          while (usedKeys.has(`${type}-${seq}`)) seq += 1;
          const nodeKey = `${type}-${seq}`;
          usedKeys.add(nodeKey);
          seeded = [
            ...seeded,
            {
              id: randomId(),
              type: "tool",
              data: {
                kind: "tool",
                label: tool.display_name || tool.name || type,
                toolType: type,
                nodeKey,
                config: {},
              },
            },
          ];
        }

        // Store the defaults each config panel displays, including on nodes
        // saved before this existed, so what is shown is what gets published.
        // Any node changed here shows as unsaved against the loaded draft.
        seeded = seeded.map((n) => {
          if (n.data.kind === "main" || !n.data.toolType) return n;
          const { config, changed } = withConfigDefaults(
            n.data.config as Record<string, unknown> | undefined,
            byType.get(n.data.toolType)
          );
          return changed ? { ...n, data: { ...n.data, config } } : n;
        });

        const loadedRest: DefinitionRest = {
          schema_version: def.schema_version,
          edges: def.edges,
          runtime: def.runtime,
        };
        const loadedBlockId = def.code_blocks[0]?.id ?? newWorkflowDefinition().code_blocks[0].id;
        updatedAtRef.current = wf.updated_at;
        const loadedCode = def.code_blocks[0]?.code ?? "";
        const loadedLogic = def.quickSetup?.extraLogic ?? "";
        const saved = buildDefinition(
          loadedRest,
          loadedBlockId,
          def.nodes.map((n) => withCompleteness(n, byType)),
          loadedCode,
          loadedLogic
        );
        setRest(loadedRest);
        setBlockId(loadedBlockId);
        setName(wf.name || workflowKey);
        setEdgeId(wf.edge_id ?? null);
        setTools(toolList);
        setNodes(seeded.map((n) => withCompleteness(n, byType)));
        setCodeSourceState(loadedCode);
        setExtraLogic(loadedLogic);
        setSavedDefinition(saved);
        setHistory(emptyHistory());
        void validateSaved(saved);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load workflow.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [projectKey, workflowKey, withCompleteness, validateSaved]);

  const addNode = useCallback((tool: ToolManifest) => {
    checkpoint(`add:${randomId()}`);
    setNodes((nds) => {
      const prefix = keyFromName(tool.type) || "tool";
      const used = new Set(nds.map((n) => String(n.data?.nodeKey || "")));
      let seq = 1;
      while (used.has(`${prefix}-${seq}`)) seq += 1;
      const { config } = withConfigDefaults(undefined, tool);
      return [
        ...nds,
        {
          id: randomId(),
          type: "tool",
          data: {
            kind: "tool",
            label: tool.display_name || tool.name || tool.type,
            toolType: tool.type,
            nodeKey: `${prefix}-${seq}`,
            config,
            configComplete: isConfigComplete(config, tool),
          },
        },
      ];
    });
  }, [checkpoint]);

  const updateNodeConfig = useCallback(
    (nodeId: string, config: Record<string, unknown>) => {
      checkpoint(`config:${nodeId}`);
      setNodes((nds) =>
        nds.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                data: {
                  ...n.data,
                  config,
                  configComplete: isConfigComplete(config, toolByType.get(n.data.toolType ?? "")),
                },
              }
            : n
        )
      );
    },
    [toolByType, checkpoint]
  );

  const removeNode = useCallback(
    (nodeId: string) => {
      checkpoint(`remove:${nodeId}`);
      setNodes((nds) => nds.filter((n) => n.id !== nodeId));
    },
    [checkpoint]
  );

  /** Replaces the whole node list in one undoable step (used to convert Camera nodes to a Cameras node). */
  const replaceNodes = useCallback(
    (next: FlowNode<FlowData>[]) => {
      checkpoint(`replace:${randomId()}`);
      setNodes(next);
    },
    [checkpoint]
  );

  const setCodeSource = useCallback(
    (code: string) => {
      if (code === latestRef.current.codeSource) return;
      checkpoint("code");
      setCodeSourceState(code);
    },
    [checkpoint]
  );

  const setExtraLogicText = useCallback(
    (text: string) => {
      if (text === latestRef.current.extraLogic) return;
      checkpoint("logic");
      setExtraLogic(text);
    },
    [checkpoint]
  );

  const restore = useCallback((snapshot: EditSnapshot) => {
    setNodes(snapshot.nodes);
    setCodeSourceState(snapshot.codeSource);
    setExtraLogic(snapshot.extraLogic);
  }, []);

  // Undo/redo cover node add/remove/config, main.py and the extra-logic text.
  // Saving is not an edit: undoing past a save just makes the draft dirty again.
  const undo = useCallback(() => {
    const result = undoEdit(history, { nodes, codeSource, extraLogic });
    if (!result) return;
    setHistory(result.history);
    restore(result.state);
  }, [history, nodes, codeSource, extraLogic, restore]);

  const redo = useCallback(() => {
    const result = redoEdit(history, { nodes, codeSource, extraLogic });
    if (!result) return;
    setHistory(result.history);
    restore(result.state);
  }, [history, nodes, codeSource, extraLogic, restore]);

  const serialize = useCallback(
    () => buildDefinition(rest, blockId, nodes, codeSource, extraLogic),
    [rest, blockId, nodes, codeSource, extraLogic]
  );

  const current = useMemo(() => serialize(), [serialize]);
  const dirty = useMemo(
    () => savedDefinition !== null && JSON.stringify(current) !== JSON.stringify(savedDefinition),
    [current, savedDefinition]
  );
  // Nodes whose current definition differs from (or is missing in) the saved draft.
  const unsavedNodeIds = useMemo(() => {
    const unsaved = new Set<string>();
    if (!savedDefinition) return unsaved;
    const savedById = new Map(savedDefinition.nodes.map((n) => [n.id, JSON.stringify(n)]));
    for (const node of current.nodes) {
      if (savedById.get(node.id) !== JSON.stringify(node)) unsaved.add(node.id);
    }
    return unsaved;
  }, [current, savedDefinition]);

  // Publishing a version bumps the workflow row's own `updated_at` on the
  // backend (ai-service's PublishVersion -> UpdateWorkflowStatus always sets
  // updated_at = NOW(), not just on first publish) — the same real behavior
  // v1's openDeploy() works around by re-fetching the workflow and updating
  // its held `updated_at` after every publish. Without this, the next Save
  // Draft after a Deploy sends a now-stale lock timestamp and gets a false
  // 409 "changed elsewhere" conflict. DeployDialog calls this once its own
  // publish step succeeds.
  const syncUpdatedAt = useCallback((updatedAt: string) => {
    updatedAtRef.current = updatedAt;
  }, []);

  const persist = useCallback(
    async (draft: ApiDefinition): Promise<boolean> => {
      setError(null);
      try {
        const res = await saveWorkflowDraft(projectKey, workflowKey, {
          draft_json: draft,
          updated_at: updatedAtRef.current,
        });
        updatedAtRef.current = res.updated_at;
        setSavedDefinition(draft);
        void validateSaved(draft);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save draft.");
        return false;
      }
    },
    [projectKey, workflowKey, validateSaved]
  );

  // Resolves true once the draft is saved, false when saving failed (the
  // error is already in `error`), so callers that depend on the saved draft —
  // logic generation reads it server-side — can stop instead of using stale
  // Node Setup.
  const save = useCallback(async (): Promise<boolean> => {
    setSaving(true);
    try {
      return await persist(serialize());
    } finally {
      setSaving(false);
    }
  }, [persist, serialize]);

  // Saves one node's current config onto the last saved draft, leaving every
  // other unsaved edit (other nodes, main.py, removals) unsaved.
  const saveNode = useCallback(
    async (nodeId: string): Promise<boolean> => {
      if (!savedDefinition) return false;
      const node = current.nodes.find((n) => n.id === nodeId);
      if (!node) return false;
      const exists = savedDefinition.nodes.some((n) => n.id === nodeId);
      const savedEdgeIds = new Set(savedDefinition.edges.map((e) => e.id));
      const draft: ApiDefinition = {
        ...savedDefinition,
        nodes: exists
          ? savedDefinition.nodes.map((n) => (n.id === nodeId ? node : n))
          : [...savedDefinition.nodes, node],
        edges: [
          ...savedDefinition.edges,
          ...current.edges.filter(
            (e) => (e.source === nodeId || e.target === nodeId) && !savedEdgeIds.has(e.id)
          ),
        ],
      };
      setSavingNodeId(nodeId);
      try {
        return await persist(draft);
      } finally {
        setSavingNodeId(null);
      }
    },
    [current, persist, savedDefinition]
  );

  return {
    tools,
    name,
    edgeId,
    setEdgeId,
    nodes,
    codeSource,
    extraLogic,
    loading,
    error,
    dirty,
    saving,
    savingNodeId,
    unsavedNodeIds,
    nodeErrors,
    validated,
    addNode,
    updateNodeConfig,
    removeNode,
    replaceNodes,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    setCodeSource,
    setExtraLogic: setExtraLogicText,
    save,
    saveNode,
    serialize,
    current,
    syncUpdatedAt,
  };
}
