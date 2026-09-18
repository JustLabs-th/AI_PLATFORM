"use client";

import { Archive, Pencil, Trash2 } from "lucide-react";
import type { PythonPackage } from "@/lib/pythonPackagesApi";

interface PackageCardProps {
  item: PythonPackage;
  busy: boolean;
  onToggleAllowed: (item: PythonPackage, allowed: boolean) => void;
  onManageFiles: (item: PythonPackage) => void;
  onEdit: (item: PythonPackage) => void;
  onRemove: (item: PythonPackage) => void;
}

export function PackageCard({ item, busy, onToggleAllowed, onManageFiles, onEdit, onRemove }: PackageCardProps) {
  return (
    <div className={`rounded-box border border-base-300 bg-base-100 p-4 ${item.allowed ? "" : "opacity-65"}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-sm font-semibold">{item.display_name || item.name}</p>
            <span className={`badge badge-xs ${item.allowed ? "badge-success" : "badge-ghost"}`}>
              {item.allowed ? "Allowed" : "Disabled"}
            </span>
          </div>
          <p className="truncate font-mono text-xs text-base-content/50">{item.name}</p>
        </div>
        <input
          type="checkbox"
          checked={item.allowed}
          disabled={busy}
          onChange={(e) => onToggleAllowed(item, e.target.checked)}
          aria-label={`Allow ${item.name}`}
          className="toggle toggle-primary toggle-sm shrink-0"
        />
      </div>

      <p className="mt-2 min-h-10 text-xs leading-relaxed text-base-content/60">
        {item.description || "No description."}
      </p>

      <span className="badge badge-outline badge-sm mt-1.5 font-mono">
        {item.version_constraint || "Any approved version"}
      </span>

      <div className="mt-3 flex items-center justify-between gap-1">
        <button type="button" onClick={() => onManageFiles(item)} className="btn btn-outline btn-xs">
          <Archive size={12} /> Add / manage wheels
        </button>
        <div className="flex gap-1">
          <button
            type="button"
            aria-label={`Edit ${item.name}`}
            onClick={() => onEdit(item)}
            className="btn btn-ghost btn-square btn-xs"
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            aria-label={`Remove ${item.name}`}
            disabled={busy}
            onClick={() => onRemove(item)}
            className="btn btn-ghost btn-square btn-xs text-error"
          >
            <Trash2 size={12} />
          </button>
        </div>
      </div>
    </div>
  );
}
