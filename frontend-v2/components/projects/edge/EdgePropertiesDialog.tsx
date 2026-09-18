"use client";

import { useEffect, useRef, useState } from "react";

// browser-only; this component only ever renders client-side (RouteGuard
// blocks SSR of the (app) tree), so a lazy initializer is hydration-safe.
const initialServerUrl =
  typeof window !== "undefined" ? `${window.location.origin}/api/ai` : "/api/ai";
import { Check, Copy } from "lucide-react";
import type { ProjectEdge } from "@/lib/projectEdgesApi";

interface EdgePropertiesDialogProps {
  projectKey: string;
  edge: ProjectEdge | null;
  onClose: () => void;
}

/** Enrollment reference for pointing an Edge Agent at this project. */
export function EdgePropertiesDialog({ projectKey, edge, onClose }: EdgePropertiesDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [serverUrl] = useState(initialServerUrl);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (edge) dialogRef.current?.showModal();
    else dialogRef.current?.close();
  }, [edge]);

  const copy = (label: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopied(label);
    window.setTimeout(() => setCopied((c) => (c === label ? null : c)), 1500);
  };

  const rows: [string, string][] = edge
    ? [
        ["Server URL", serverUrl],
        ["Project Key", projectKey],
        ["Edge Name", edge.name],
        ["Edge Key", edge.edge_key],
      ]
    : [];

  return (
    <dialog ref={dialogRef} className="modal" onClose={onClose}>
      <div className="modal-box max-w-md">
        <h3 className="text-base font-semibold">Edge properties</h3>

        <div className="mt-4 flex flex-col gap-3">
          {rows.map(([label, value]) => (
            <label key={label} className="flex flex-col gap-1">
              <span className="text-xs text-base-content/60">{label}</span>
              <div className="join w-full">
                <input
                  readOnly
                  value={value}
                  className="input input-sm join-item w-full font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => copy(label, value)}
                  aria-label={`Copy ${label}`}
                  className="btn btn-sm join-item"
                >
                  {copied === label ? <Check size={13} className="text-success" /> : <Copy size={13} />}
                </button>
              </div>
            </label>
          ))}

          <label className="flex flex-col gap-1">
            <span className="text-xs text-base-content/60">API Token</span>
            <input
              readOnly
              value="••••••••••••••"
              className="input input-sm w-full font-mono text-xs"
            />
            <span className="text-[0.7rem] text-base-content/40">
              Tokens are write-only. Rotate from the Edge Registry to issue a new one.
            </span>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs text-base-content/60">Heartbeat interval</span>
            <input
              readOnly
              value="30 seconds"
              className="input input-sm w-full font-mono text-xs"
            />
          </label>
        </div>

        <div className="modal-action mt-5">
          <button type="button" onClick={() => dialogRef.current?.close()} className="btn btn-primary btn-sm">
            Close
          </button>
        </div>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button aria-label="Close">close</button>
      </form>
    </dialog>
  );
}
