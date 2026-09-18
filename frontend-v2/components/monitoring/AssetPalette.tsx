"use client";

import type { DragEvent } from "react";
import { LandPlot, Trash2 } from "lucide-react";
import { assetIcon } from "@/components/monitoring/assetIcon";
import { assetCatalog, type AssetType } from "@/lib/monitoringDiagram";

interface AssetPaletteProps {
  onAddAsset: (type: AssetType) => void;
  onAddZone: () => void;
  onClear: () => void;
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

export function AssetPalette({ onAddAsset, onAddZone, onClear }: AssetPaletteProps) {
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
        {assetCatalog.map((item) => (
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
      <p className="text-[10px] text-base-content/45">
        Drag from a node handle to another node to draw a connection.
      </p>
      <button type="button" onClick={onClear} className="btn btn-ghost btn-xs mt-3 self-start text-error">
        <Trash2 size={12} /> Clear Diagram
      </button>
    </div>
  );
}
