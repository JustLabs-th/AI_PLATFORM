"use client";

import { useState, type DragEvent } from "react";
import { LandPlot, Plus, Trash2 } from "lucide-react";
import { assetIcon } from "@/components/monitoring/assetIcon";
import { assetCatalog, type AssetType } from "@/lib/monitoringDiagram";

interface AssetPaletteProps {
  onAddAsset: (type: AssetType, position?: undefined, extra?: Record<string, unknown>) => void;
  onAddZone: () => void;
  onClear: () => void;
  guidesEnabled: boolean;
  onGuidesChange: (enabled: boolean) => void;
  snapToGrid: boolean;
  onSnapToGridChange: (enabled: boolean) => void;
}

const DRAG_MIME = "application/x-tianyan-monitoring-node";

export function beginPaletteDrag(event: DragEvent, itemType: AssetType | "zone") {
  event.dataTransfer.setData(DRAG_MIME, itemType);
  event.dataTransfer.effectAllowed = "copy";
}

export function readPaletteDrag(event: DragEvent): (AssetType | "zone") | null {
  const value = event.dataTransfer.getData(DRAG_MIME);
  return value ? (value as AssetType | "zone") : null;
}

export function AssetPalette({
  onAddAsset,
  onAddZone,
  onClear,
  guidesEnabled,
  onGuidesChange,
  snapToGrid,
  onSnapToGridChange,
}: AssetPaletteProps) {
  const [customName, setCustomName] = useState("");
  const [customType, setCustomType] = useState("");

  const addCustom = () => {
    const name = customName.trim();
    const typeName = customType.trim();
    onAddAsset("custom", undefined, {
      ...(name ? { label: name } : {}),
      ...(typeName ? { typeName } : {}),
    });
    setCustomName("");
    setCustomType("");
  };

  return (
    <div className="pointer-events-auto flex w-52 flex-col overflow-y-auto rounded-box border border-base-300 bg-base-100/95 p-3 shadow-lg backdrop-blur">
      <p className="mb-2 text-sm font-bold">Asset Palette</p>
      <button
        type="button"
        draggable
        onClick={onAddZone}
        onDragStart={(e) => beginPaletteDrag(e, "zone")}
        className="btn btn-outline btn-sm mb-2 justify-start active:cursor-grabbing"
        style={{ cursor: "grab" }}
      >
        <LandPlot size={14} /> Project Zone
      </button>
      <div className="divider my-1" />
      <div className="flex flex-col gap-0.5">
        {assetCatalog.filter((item) => item.type !== "custom").map((item) => (
          <button
            key={item.type}
            type="button"
            draggable
            onClick={() => onAddAsset(item.type)}
            onDragStart={(e) => beginPaletteDrag(e, item.type)}
            className="btn btn-ghost btn-sm justify-start active:cursor-grabbing"
            style={{ cursor: "grab" }}
          >
            {assetIcon(item.type)} {item.label}
          </button>
        ))}
      </div>
      <div className="divider my-1" />
      <p className="mb-1 text-xs font-semibold">Custom node</p>
      <form
        className="flex flex-col gap-1"
        onSubmit={(e) => {
          e.preventDefault();
          addCustom();
        }}
      >
        <input
          type="text"
          value={customName}
          onChange={(e) => setCustomName(e.target.value)}
          placeholder="Name, e.g. PLC Line 3"
          maxLength={60}
          className="input input-xs w-full"
          aria-label="Custom node name"
        />
        <input
          type="text"
          value={customType}
          onChange={(e) => setCustomType(e.target.value)}
          placeholder="Type, e.g. PLC (optional)"
          maxLength={30}
          className="input input-xs w-full"
          aria-label="Custom node type"
        />
        <button type="submit" className="btn btn-outline btn-xs justify-start">
          <Plus size={12} /> Add custom node
        </button>
      </form>
      <div className="divider my-1" />
      <label className="flex cursor-pointer items-center justify-between gap-2 text-xs">
        Alignment guides
        <input
          type="checkbox"
          checked={guidesEnabled}
          onChange={(e) => onGuidesChange(e.target.checked)}
          className="toggle toggle-primary toggle-xs"
        />
      </label>
      <label className="mt-1 flex cursor-pointer items-center justify-between gap-2 text-xs">
        Snap to grid
        <input
          type="checkbox"
          checked={snapToGrid}
          onChange={(e) => onSnapToGridChange(e.target.checked)}
          className="toggle toggle-primary toggle-xs"
        />
      </label>
      <div className="divider my-1" />
      <p className="mb-1 text-xs font-semibold">How to place nodes</p>
      <ol className="list-decimal space-y-0.5 pl-4 text-[10px] text-base-content/60">
        <li>Click an item to add it, or drag it onto the canvas.</li>
        <li>
          Select tool (V): drag on empty canvas to box-select, or Ctrl+click nodes; then drag any
          selected node to move the group. Pan tool (H) or right-drag moves the view.
        </li>
        <li>Project Zones always stay behind the other nodes and move on their own.</li>
        <li>Ctrl+Z undoes, Ctrl+Shift+Z (or Ctrl+Y) redoes - moves, resizes, adds, deletes, links and property edits.</li>
        <li>Ctrl+C / Ctrl+V copy and paste the selection (with the links between them); Ctrl+D duplicates it.</li>
        <li>While dragging, dashed lines show when a node lines up with another — release to snap.</li>
        <li>Drag from any dot on a node (top, bottom, left or right) to a dot on another node to connect them.</li>
        <li>Click a node to rename it or map it to a Project, Edge or Camera.</li>
        <li>Delete/Backspace removes the selected item. Save Layout when done.</li>
      </ol>
      <button type="button" onClick={onClear} className="btn btn-ghost btn-xs mt-3 self-start text-error">
        <Trash2 size={12} /> Clear Diagram
      </button>
    </div>
  );
}
