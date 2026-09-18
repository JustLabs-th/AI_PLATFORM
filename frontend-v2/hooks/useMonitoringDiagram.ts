"use client";

import { useCallback, useEffect, useState } from "react";
import { addEdge, useEdgesState, useNodesState, type Connection, type Edge } from "@xyflow/react";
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

/**
 * Owns the "Big Picture" diagram's node/edge state (React Flow's own state
 * hooks, not plain useState — they handle drag/resize/selection deltas React
 * Flow emits), selection, edit/monitor mode, and persistence. Loads once
 * from localStorage on mount; every other mutation is local until the user
 * hits Save.
 */
export function useMonitoringDiagram() {
  const [nodes, setNodes, onNodesChange] = useNodesState<DiagramNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [mode, setMode] = useState<EditorMode>("edit");
  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [selectedEdgeId, setSelectedEdgeId] = useState("");
  const [savedMessage, setSavedMessage] = useState("");

  useEffect(() => {
    Promise.resolve().then(() => {
      const saved = readDiagram();
      setNodes(saved.nodes);
      setEdges(saved.edges);
    });
  }, [setNodes, setEdges]);

  const addAsset = useCallback(
    (assetType: AssetType, position?: { x: number; y: number }) => {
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
        },
        zIndex: 10,
      };
      setNodes((current) => [...current, node]);
      setSelectedNodeId(node.id);
    },
    [nodes, setNodes]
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
      setNodes((current) => [...current, node]);
      setSelectedNodeId(node.id);
    },
    [nodes, setNodes]
  );

  const updateSelectedNode = useCallback(
    (patch: Record<string, unknown>) => {
      if (!selectedNodeId) return;
      setNodes((current) =>
        current.map((node) => (node.id === selectedNodeId ? { ...node, data: { ...node.data, ...patch } } : node))
      );
    },
    [selectedNodeId, setNodes]
  );

  const updateSelectedEdge = useCallback(
    (patch: Partial<Edge>, dataPatch: Record<string, unknown> = {}) => {
      if (!selectedEdgeId) return;
      setEdges((current) =>
        current.map((edge) =>
          edge.id === selectedEdgeId ? { ...edge, ...patch, data: { ...(edge.data || {}), ...dataPatch } } : edge
        )
      );
    },
    [selectedEdgeId, setEdges]
  );

  const reverseSelectedEdge = useCallback(() => {
    if (!selectedEdgeId) return;
    setEdges((current) =>
      current.map((edge) => (edge.id === selectedEdgeId ? { ...edge, source: edge.target, target: edge.source } : edge))
    );
  }, [selectedEdgeId, setEdges]);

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
    setNodes([]);
    setEdges([]);
    setSelectedNodeId("");
    setSelectedEdgeId("");
    clearSavedDiagram();
  }, [setNodes, setEdges]);

  const onConnect = useCallback(
    (connection: Connection) =>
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
      ),
    [setEdges]
  );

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
  };
}
