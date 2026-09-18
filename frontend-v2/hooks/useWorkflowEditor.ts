"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getWorkflow, listWorkflowTools, saveWorkflowDraft } from "@/lib/workflowApi";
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
import { randomId } from "@/lib/uuid";

const SEED_TYPES = ["camera", "model", "event"] as const;

function isConfigComplete(config: Record<string, unknown> | undefined, tool?: ToolManifest): boolean {
  const required = tool?.config_schema?.required ?? [];
  if (required.length === 0) return true;
  return required.every((k) => {
    const v = config?.[k];
    return v !== undefined && v !== null && v !== "";
  });
}

/**
 * State for the Workflow editor. The upstream UX (since the July 2026
 * "replace canvas with Quick Setup" change) is a **linear node list + one
 * Python file**, not a graph — so this owns a node list (Camera / Model /
 * Event seeded if absent), each node's config, the single `main.py`
 * source, and Save (`PUT .../draft`, optimistic lock). Packages / edges in
 * `draft_json` round-trip untouched.
 */
export function useWorkflowEditor(projectKey: string, workflowKey: string) {
  const [tools, setTools] = useState<ToolManifest[]>([]);
  const [name, setName] = useState(workflowKey);
  const [nodes, setNodes] = useState<FlowNode<FlowData>[]>([]);
  const [codeSource, setCodeSourceState] = useState("");
  const [extraLogic, setExtraLogic] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Packages UI was removed (2026-09-15, "packages เอาออก เราไม่ได้ใช้แล้ว") —
  // `runtime` (including its `packages` mirror) round-trips through
  // draft_json untouched, so it stays in the same ref as schema_version/edges
  // rather than real state now that nothing mutates it from the UI.
  const restRef = useRef<Pick<WorkflowDefinition, "schema_version" | "edges" | "runtime">>({
    schema_version: 2,
    edges: [],
    runtime: newWorkflowDefinition().runtime,
  });
  const blockIdRef = useRef<string>(newWorkflowDefinition().code_blocks[0].id);
  const updatedAtRef = useRef<string | undefined>(undefined);
  const toolByType = useMemo(() => new Map(tools.map((t) => [t.type, t])), [tools]);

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

        // Seed the Camera -> Model -> Event trio if this workflow has none.
        let seeded = def.nodes;
        const usedKeys = new Set(
          seeded.map((n) => String(n.data?.nodeKey || "")).filter(Boolean)
        );
        for (const type of SEED_TYPES) {
          if (seeded.some((n) => n.data.toolType === type)) continue;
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
                config: { ...(tool.default_config as Record<string, unknown> | undefined) },
              },
            },
          ];
        }

        restRef.current = {
          schema_version: def.schema_version,
          edges: def.edges,
          runtime: def.runtime,
        };
        blockIdRef.current = def.code_blocks[0]?.id ?? blockIdRef.current;
        updatedAtRef.current = wf.updated_at;
        setName(wf.name || workflowKey);
        setTools(toolList);
        setNodes(seeded.map((n) => withCompleteness(n, byType)));
        setCodeSourceState(def.code_blocks[0]?.code ?? "");
        setExtraLogic(def.quickSetup?.extraLogic ?? "");
        setDirty(false);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load workflow.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [projectKey, workflowKey, withCompleteness]);

  const addNode = useCallback((tool: ToolManifest) => {
    setNodes((nds) => {
      const prefix = keyFromName(tool.type) || "tool";
      const used = new Set(nds.map((n) => String(n.data?.nodeKey || "")));
      let seq = 1;
      while (used.has(`${prefix}-${seq}`)) seq += 1;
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
            config: { ...(tool.default_config as Record<string, unknown> | undefined) },
            configComplete: isConfigComplete(
              tool.default_config as Record<string, unknown> | undefined,
              tool
            ),
          },
        },
      ];
    });
    setDirty(true);
  }, []);

  const updateNodeConfig = useCallback(
    (nodeId: string, config: Record<string, unknown>) => {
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
      setDirty(true);
    },
    [toolByType]
  );

  const removeNode = useCallback((nodeId: string) => {
    setNodes((nds) => nds.filter((n) => n.id !== nodeId));
    setDirty(true);
  }, []);

  const setCodeSource = useCallback((code: string) => {
    setCodeSourceState(code);
    setDirty(true);
  }, []);

  const setExtraLogicText = useCallback((text: string) => {
    setExtraLogic(text);
    setDirty(true);
  }, []);

  const serialize = useCallback(
    () =>
      toApiWorkflowDefinition({
        schema_version: restRef.current.schema_version,
        nodes,
        edges: restRef.current.edges,
        runtime: restRef.current.runtime,
        code_blocks: [{ id: blockIdRef.current, name: "main.py", code: codeSource }],
        quickSetup: { extraLogic },
      } as WorkflowDefinition),
    [nodes, codeSource, extraLogic]
  );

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

  const save = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      const draft = serialize();
      const res = await saveWorkflowDraft(projectKey, workflowKey, {
        draft_json: draft,
        updated_at: updatedAtRef.current,
      });
      updatedAtRef.current = res.updated_at;
      setDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save draft.");
    } finally {
      setSaving(false);
    }
  }, [projectKey, workflowKey, serialize]);

  return {
    tools,
    name,
    nodes,
    codeSource,
    extraLogic,
    loading,
    error,
    dirty,
    saving,
    addNode,
    updateNodeConfig,
    removeNode,
    setCodeSource,
    setExtraLogic: setExtraLogicText,
    save,
    serialize,
    syncUpdatedAt,
  };
}
