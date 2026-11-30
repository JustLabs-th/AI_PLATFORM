"use client";

import { useState } from "react";
import { Check, ExternalLink, KeyRound, Pencil, Trash2, X } from "lucide-react";
import { MAX_EDGE_NAME_LENGTH, normalizeEdgeName } from "@/lib/edgeName";
import type { RegistryEdge } from "@/lib/edgeRegistryApi";

interface ProjectOption {
  project_key: string;
  name: string;
}

interface EdgeCardProps {
  edge: RegistryEdge;
  projects: ProjectOption[];
  busy: boolean;
  onAssign: (edgeKey: string, projectKey: string) => void;
  onSetAccess: (edgeKey: string, active: boolean) => void;
  onRename: (edgeKey: string, name: string) => Promise<void>;
  onRotateToken: (edgeKey: string) => void;
  onDelete: (edgeKey: string) => void;
}

export function EdgeCard({ edge, projects, busy, onAssign, onSetAccess, onRename, onRotateToken, onDelete }: EdgeCardProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [renameError, setRenameError] = useState("");
  const disabled = edge.access_status === "disabled";
  const online = edge.status === "online";
  const ip = edge.last_heartbeat_ip?.trim() || "";
  // Only build a link for a plain IPv4 address — the value comes from the backend, so don't trust it blindly.
  const safeHost = /^\d{1,3}(\.\d{1,3}){3}$/.test(ip) ? ip : "";

  const startEdit = () => {
    setDraft(edge.name);
    setRenameError("");
    setEditing(true);
  };
  const saveName = async () => {
    const name = normalizeEdgeName(draft);
    if (!name) {
      setRenameError(`Use 1-${MAX_EDGE_NAME_LENGTH} characters, without control characters.`);
      return;
    }
    if (name === edge.name) {
      setEditing(false);
      return;
    }
    try {
      await onRename(edge.edge_key, name);
      setEditing(false);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : "Could not rename this Edge.");
    }
  };

  return (
    <div className={`rounded-box border border-base-300 bg-base-100 p-4 ${disabled ? "opacity-70" : ""}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={`h-2 w-2 shrink-0 rounded-full ${online ? "bg-success" : "bg-base-content/25"}`} />
          <div className="min-w-0">
            {editing ? (
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-1">
                  <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveName();
                      if (e.key === "Escape") setEditing(false);
                    }}
                    disabled={busy}
                    maxLength={MAX_EDGE_NAME_LENGTH * 2}
                    aria-label={`Name for ${edge.edge_key}`}
                    className="input input-sm w-44"
                    autoFocus
                  />
                  <button type="button" onClick={() => void saveName()} disabled={busy} className="btn btn-ghost btn-xs" aria-label="Save name">
                    <Check size={14} />
                  </button>
                  <button type="button" onClick={() => setEditing(false)} disabled={busy} className="btn btn-ghost btn-xs" aria-label="Cancel rename">
                    <X size={14} />
                  </button>
                </div>
                {renameError && <p className="text-xs text-error">{renameError}</p>}
              </div>
            ) : (
              <p className="flex items-center gap-1 truncate text-sm font-semibold">
                <span className="truncate">{edge.name}</span>
                <button type="button" onClick={startEdit} disabled={busy} className="btn btn-ghost btn-xs" aria-label={`Rename ${edge.name}`}>
                  <Pencil size={12} />
                </button>
              </p>
            )}
            <p className="truncate text-xs text-base-content/50">
              {edge.edge_model} &middot; SN {edge.serial_number || "—"}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <span className={`badge badge-sm ${online ? "badge-success" : "badge-ghost"}`}>
            {edge.status || "offline"}
          </span>
          <span className={`badge badge-sm badge-outline ${disabled ? "badge-error" : "badge-success"}`}>
            {disabled ? "Access disabled" : "Access active"}
          </span>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <span className="badge badge-sm font-mono">{edge.edge_key}</span>
        <span className="badge badge-sm badge-outline">{edge.device_type}</span>
        {edge.app_version && <span className="badge badge-sm badge-outline">Agent {edge.app_version}</span>}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="text-base-content/50">IP</span>
        {ip ? (
          <>
            <span className="font-mono tabular-nums">{ip}</span>
            {safeHost && (
              <a
                href={`http://${safeHost}:9090`}
                target="_blank"
                rel="noopener noreferrer"
                className="link link-primary inline-flex items-center gap-1 font-mono"
              >
                :9090 <ExternalLink size={11} />
              </a>
            )}
          </>
        ) : (
          <span className="text-base-content/50">—</span>
        )}
      </div>

      <fieldset className="fieldset mt-3">
        <legend className="fieldset-legend">Assigned project</legend>
        <select
          value={edge.project_key || ""}
          disabled={busy}
          onChange={(e) => onAssign(edge.edge_key, e.target.value)}
          className="select select-sm w-full"
        >
          <option value="">Unassigned</option>
          {projects.map((project) => (
            <option key={project.project_key} value={project.project_key}>
              {project.name}
            </option>
          ))}
        </select>
      </fieldset>

      <div className="mt-3 flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={!disabled}
            disabled={busy}
            onChange={(e) => onSetAccess(edge.edge_key, e.target.checked)}
            aria-label={`API access for ${edge.name}`}
            className="toggle toggle-primary toggle-sm"
          />
          Allow device access
        </label>
        <div className="flex gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onRotateToken(edge.edge_key)}
            className="btn btn-outline btn-xs"
          >
            <KeyRound size={12} /> Rotate token
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onDelete(edge.edge_key)}
            className="btn btn-outline btn-xs text-error"
          >
            <Trash2 size={12} /> Delete
          </button>
        </div>
      </div>
    </div>
  );
}
