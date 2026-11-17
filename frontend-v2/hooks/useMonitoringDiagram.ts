"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  addEdge,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type NodeChange,
} from "@xyflow/react";
import {
  assetCatalog,
  clearSavedDiagram,
  defaultEdgeData,
  readDiagram,
  saveDiagram as persistDiagram,
  type AssetType,
  type DiagramNode,
  type EditorMode,
} from "@/lib/monitoringDiagram";
import { randomId } from "@/lib/uuid";
import { snapToGuides } from "@/lib/monitoringHelperLines";
import { rectOf } from "@/lib/monitoringZones";
import { copySelection, pasteClipboard, type DiagramClipboard } from "@/lib/monitoringClipboard";
import { emptyHistory, recordEdit, redoEdit, undoEdit, type EditHistory } from "@/lib/workflowEditor/editHistory";

/** What undo/redo restores: the whole drawing. */
interface DiagramSnapshot {
  nodes: DiagramNode[];
  edges: Edge[];
}

/** Canvas tool in Edit mode: drag on empty canvas draws a selection box, or pans the view. */
export type CanvasTool = "select" | "pan";

export interface HelperLines {
  vertical?: number;
  horizontal?: number;
}


/**
 * Owns the "Big Picture" diagram's node/edge state (React Flow's own state
 * hooks, not plain useState — they handle drag/resize/selection deltas React
 * Flow emits), selection, edit/monitor mode, and persistence. Loads once
 * from localStorage on mount; every other mutation is local until the user
 * hits Save.
 */
export function useMonitoringDiagram() {
  const [nodes, setNodes, applyNodesChange] = useNodesState<DiagramNode>([]);
  const [edges, setEdges, applyEdgesChange] = useEdgesState<Edge>([]);
  const [mode, setMode] = useState<EditorMode>("edit");
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [selectedEdgeId, setSelectedEdgeId] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  const [guidesEnabled, setGuidesEnabled] = useState(true);
  // On by default: the edit-mode grid matches the 14-unit snap, so nodes line up.
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [helperLines, setHelperLines] = useState<HelperLines>({});
  const [tool, setTool] = useState<CanvasTool>("select");
  const [selectedCount, setSelectedCount] = useState(0);

  // ── Undo / redo ───────────────────────────────────────────────────────────
  // checkpoint(key) records the drawing as it was before an edit. Edits with
  // the same key within a second (typing a name) form one step.
  const [history, setHistory] = useState<EditHistory<DiagramSnapshot>>(emptyHistory);
  const latestRef = useRef<DiagramSnapshot>({ nodes, edges });
  useEffect(() => {
    latestRef.current = { nodes, edges };
  }, [nodes, edges]);
  const checkpoint = useCallback((key: string) => {
    const before = latestRef.current;
    setHistory((h) => recordEdit(h, before, key, Date.now()));
  }, []);
  const restore = useCallback(
    (snapshot: DiagramSnapshot) => {
      setNodes(snapshot.nodes.map((n) => ({ ...n, selected: false, dragging: false })));
      setEdges(snapshot.edges.map((e) => ({ ...e, selected: false })));
      setSelectedNodeId("");
      setSelectedEdgeId("");
    },
    [setNodes, setEdges]
  );
  const undo = useCallback(() => {
    const result = undoEdit(history, { nodes, edges });
    if (!result) return;
    setHistory(result.history);
    restore(result.state);
  }, [history, nodes, edges, restore]);
  const redo = useCallback(() => {
    const result = redoEdit(history, { nodes, edges });
    if (!result) return;
    setHistory(result.history);
    restore(result.state);
  }, [history, nodes, edges, restore]);

  // One drag / one resize = one undo step.
  const draggingRef = useRef(false);
  const resizingRef = useRef(false);

  // The Properties panel edits one item, so it only follows a single selection;
  // a multi-selection is for moving/deleting a group together.
  const onSelectionChange = useCallback((selNodes: DiagramNode[], selEdges: Edge[]) => {
    setSelectedCount(selNodes.length + selEdges.length);
    const single = selNodes.length + selEdges.length === 1;
    setSelectedNodeId(single ? selNodes[0]?.id || "" : "");
    setSelectedEdgeId(single ? selEdges[0]?.id || "" : "");
  }, []);

  // While a single node is dragged, snap it onto other nodes' edges/centers
  // and expose the guide lines to draw; clear them when the drag ends. A zone
  // moves on its own - the nodes drawn over it stay where they are.
  const onNodesChange = useCallback(
    (changes: NodeChange<DiagramNode>[]) => {
      if (!draggingRef.current && changes.some((c) => c.type === "position" && c.dragging)) {
        checkpoint(`drag:${randomId()}`);
        draggingRef.current = true;
      }
      if (changes.some((c) => c.type === "dimensions" && c.resizing)) {
        if (!resizingRef.current) checkpoint(`resize:${randomId()}`);
        resizingRef.current = true;
      } else if (changes.some((c) => c.type === "dimensions" && c.resizing === false)) {
        resizingRef.current = false;
      }
      // Fixed key: a node delete and the edge removals it causes are one step.
      if (changes.some((c) => c.type === "remove")) checkpoint("remove");

      const drag = changes.length === 1 ? changes[0] : undefined;
      if (guidesEnabled && drag?.type === "position" && drag.dragging && drag.position) {
        const moving = nodes.find((n) => n.id === drag.id);
        // Positions here are absolute; a parented node's are relative, so skip it.
        if (moving && !moving.parentId) {
          const others = nodes.filter((n) => n.id !== drag.id && !n.parentId).map(rectOf);
          const snap = snapToGuides({ ...rectOf(moving), ...drag.position }, others);
          setHelperLines({ vertical: snap.vertical, horizontal: snap.horizontal });
          applyNodesChange([{ ...drag, position: { x: snap.x, y: snap.y } }]);
          return;
        }
      }
      if (changes.some((c) => c.type === "position" && c.dragging === false)) {
        draggingRef.current = false;
        setHelperLines({});
      }
      applyNodesChange(changes);
    },
    [guidesEnabled, nodes, applyNodesChange, checkpoint]
  );

  const onEdgesChange = useCallback(
    (changes: Parameters<typeof applyEdgesChange>[0]) => {
      if (changes.some((c) => c.type === "remove")) checkpoint("remove");
      applyEdgesChange(changes);
    },
    [applyEdgesChange, checkpoint]
  );

  useEffect(() => {
    Promise.resolve().then(() => {
      const saved = readDiagram();
      setNodes(saved.nodes);
      setEdges(saved.edges);
      setHistory(emptyHistory());
    });
  }, [setNodes, setEdges]);

  const addAsset = useCallback(
    (assetType: AssetType, position?: { x: number; y: number }, extra: Record<string, unknown> = {}) => {
      const count = nodes.filter((n) => n.type === "asset" && n.data.assetType === assetType).length + 1;
      const node: DiagramNode = {
        id: `asset:${randomId()}`,
        type: "asset",
        position: position || { x: 520 + (count % 4) * 260, y: 220 + Math.floor(count / 4) * 120 },
        data: {
          assetType,
          label: `${assetCatalog.find((item) => item.type === assetType)?.label || assetType} ${count}`,
          projectId: "",
          resourceId: "",
          ...extra,
        },
        zIndex: 10,
      };
      checkpoint(`add:${node.id}`);
      setNodes((current) => [...current, node]);
      setSelectedNodeId(node.id);
    },
    [nodes, setNodes, checkpoint]
  );

  const addZone = useCallback(
    (position?: { x: number; y: number }) => {
      const count = nodes.filter((n) => n.type === "zone").length + 1;
      const node: DiagramNode = {
        id: `zone:${randomId()}`,
        type: "zone",
        position: position || { x: 380 + count * 30, y: 160 + count * 30 },
        style: { width: 900, height: 600 },
        // A literal hex, not a CSS var — this is user-editable diagram
        // content (round-trips through localStorage and a plain
        // <input type="color">, which cannot parse a CSS custom property),
        // not UI chrome. Matches frontend's original zone default.
        data: { label: `Project Zone ${count}`, projectId: "", projectName: "", zoneColor: "#0891b2" },
        zIndex: -10,
      };
      checkpoint(`add:${node.id}`);
      setNodes((current) => [...current, node]);
      setSelectedNodeId(node.id);
    },
    [nodes, setNodes, checkpoint]
  );

  const updateSelectedNode = useCallback(
    (patch: Record<string, unknown>) => {
      if (!selectedNodeId) return;
      checkpoint(`node:${selectedNodeId}`);
      setNodes((current) =>
        current.map((node) => (node.id === selectedNodeId ? { ...node, data: { ...node.data, ...patch } } : node))
      );
    },
    [selectedNodeId, setNodes, checkpoint]
  );

  const updateSelectedEdge = useCallback(
    (patch: Partial<Edge>, dataPatch: Record<string, unknown> = {}) => {
      if (!selectedEdgeId) return;
      checkpoint(`edge:${selectedEdgeId}`);
      setEdges((current) =>
        current.map((edge) =>
          edge.id === selectedEdgeId ? { ...edge, ...patch, data: { ...(edge.data || {}), ...dataPatch } } : edge
        )
      );
    },
    [selectedEdgeId, setEdges, checkpoint]
  );

  const reverseSelectedEdge = useCallback(() => {
    if (!selectedEdgeId) return;
    checkpoint(`reverse:${randomId()}`);
    setEdges((current) =>
      current.map((edge) => (edge.id === selectedEdgeId ? { ...edge, source: edge.target, target: edge.source } : edge))
    );
  }, [selectedEdgeId, setEdges, checkpoint]);

  const mapProject = useCallback(
    (projectId: string, projectName: string) => {
      updateSelectedNode({ projectId, projectName, resourceId: "" });
    },
    [updateSelectedNode]
  );

  const save = useCallback(() => {
    persistDiagram({ nodes, edges });
    setSavedMessage("Layout saved");
    window.setTimeout(() => setSavedMessage(""), 1800);
  }, [nodes, edges]);

  const clear = useCallback(() => {
    checkpoint(`clear:${randomId()}`);
    setNodes([]);
    setEdges([]);
    setSelectedNodeId("");
    setSelectedEdgeId("");
    clearSavedDiagram();
  }, [setNodes, setEdges, checkpoint]);

  const onConnect = useCallback(
    (connection: Connection) => {
      checkpoint(`connect:${randomId()}`);
      setEdges((current) =>
        addEdge(
          {
            ...connection,
            type: "pipeline",
            label: "Data Flow",
            animated: false,
            data: defaultEdgeData(),
            // Literal hex for the same reason as the zone default above —
            // this feeds a native <input type="color">. Matches frontend's
            // original pipeline default.
            style: { stroke: "#60a5fa", strokeWidth: 2 },
          },
          current
        )
      );
    },
    [setEdges, checkpoint]
  );

  // Copy / paste of the current selection. Each paste of the same copy lands a
  // step further away so repeated pastes don't stack on top of each other.
  const [clipboard, setClipboard] = useState<DiagramClipboard | null>(null);
  const [pasteCount, setPasteCount] = useState(0);

  const copy = useCallback(() => {
    const clip = copySelection(nodes, edges);
    if (!clip) return false;
    setClipboard(clip);
    setPasteCount(0);
    return true;
  }, [nodes, edges]);

  const pasteFrom = useCallback(
    (clip: DiagramClipboard, count: number) => {
      const pasted = pasteClipboard(clip, count, randomId);
      checkpoint(`paste:${randomId()}`);
      setNodes((current) => [...current.map((n) => ({ ...n, selected: false })), ...pasted.nodes]);
      setEdges((current) => [...current.map((e) => ({ ...e, selected: false })), ...pasted.edges]);
    },
    [setNodes, setEdges, checkpoint]
  );

  const paste = useCallback(() => {
    if (!clipboard) return;
    const next = pasteCount + 1;
    setPasteCount(next);
    pasteFrom(clipboard, next);
  }, [clipboard, pasteCount, pasteFrom]);

  // Duplicate = copy + paste once, without replacing what is on the clipboard.
  const duplicate = useCallback(() => {
    const clip = copySelection(nodes, edges);
    if (clip) pasteFrom(clip, 1);
  }, [nodes, edges, pasteFrom]);

  const changeMode = useCallback(
    (nextMode: EditorMode) => {
      setMode(nextMode);
      setSelectedNodeId("");
      setSelectedEdgeId("");
      setNodes((current) => current.map((node) => ({ ...node, selected: false })));
      setEdges((current) => current.map((edge) => ({ ...edge, selected: false })));
    },
    [setNodes, setEdges]
  );

  return {
    nodes,
    edges,
    onNodesChange,
    onEdgesChange,
    mode,
    changeMode,
    selectedNodeId,
    setSelectedNodeId,
    selectedEdgeId,
    setSelectedEdgeId,
    savedMessage,
    addAsset,
    addZone,
    updateSelectedNode,
    updateSelectedEdge,
    reverseSelectedEdge,
    mapProject,
    save,
    clear,
    onConnect,
    copy,
    paste,
    duplicate,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    canPaste: clipboard !== null,
    tool,
    setTool,
    selectedCount,
    onSelectionChange,
    guidesEnabled,
    setGuidesEnabled,
    snapToGrid,
    setSnapToGrid,
    helperLines,
  };
}
