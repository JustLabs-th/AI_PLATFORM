"use client";

import { useSyncExternalStore } from "react";
import { ExternalLink } from "lucide-react";
import {
  edgeDisplayUrl,
  edgesShowingDashboard,
  EDGE_LOCAL_PORT,
  type DisplayTarget,
  type EdgeDisplayMapping,
} from "@/lib/edgeDisplayUrl";
import type { ProjectEdge } from "@/lib/projectEdgesApi";

interface OpenEdgeDisplayProps {
  /** Every Edge of the project. */
  edges: ProjectEdge[];
  /** This dashboard's "Show on Edge" setting: only the Edges it is mapped to are listed. */
  mapping: EdgeDisplayMapping | undefined;
}

const TARGETS: { target: DisplayTarget; label: string; hint: string }[] = [
  { target: "network", label: "Network IP", hint: "The Edge's own address on the network" },
  { target: "location", label: "This host", hint: "The host this page was opened from" },
  { target: "loopback", label: "127.0.0.1", hint: "A browser running on the Edge itself" },
];

// The host this page was opened from. Read as an external store so it is the same on the server render and
// in the browser, then the real value once mounted.
const subscribe = () => () => {};
const currentHost = () => window.location.hostname;
const serverHost = () => "";

/**
 * Open an Edge's local display page (`:9090/display`) in a new tab, reached by its network address, by the host
 * this page came from, or by 127.0.0.1. The page has its own sign-in on the Edge: nothing secret is in the link.
 */
export function OpenEdgeDisplay({ edges, mapping }: OpenEdgeDisplayProps) {
  const hostname = useSyncExternalStore(subscribe, currentHost, serverHost);
  const shownOn = edgesShowingDashboard(edges, mapping);
  const everyEdge = Boolean(mapping?.enabled) && (mapping?.edge_ids ?? []).length === 0;

  return (
    <div className="dropdown dropdown-end">
      <button type="button" tabIndex={0} className="btn btn-ghost btn-sm">
        <ExternalLink size={14} /> Open display
      </button>
      <div tabIndex={0} className="dropdown-content z-20 mt-1 w-80 rounded-box border border-base-300 bg-base-100 p-3 shadow">
        <p className="text-xs text-base-content/60">
          Opens the Edge&apos;s own display page (<span className="font-mono">:{EDGE_LOCAL_PORT}/display</span>) in a new
          tab. It asks for the Edge&apos;s sign-in.
        </p>
        {mapping?.enabled ? (
          <p className="mt-1 text-xs text-base-content/50">
            {everyEdge ? "Shown on every Edge of the project." : `Shown on ${shownOn.length} Edge${shownOn.length === 1 ? "" : "s"}.`}{" "}
            Change this in Show on Edge.
          </p>
        ) : (
          <p className="mt-1 text-xs text-warning">
            This dashboard is not shown on any Edge. Turn on Show on Edge and pick the Edges first.
          </p>
        )}
        <ul className="mt-2 flex flex-col gap-2">
          {mapping?.enabled && shownOn.length === 0 && (
            <li className="text-xs text-base-content/40">
              {edges.length === 0 ? "No Edge assigned to this project." : "None of the picked Edges belongs to this project."}
            </li>
          )}
          {shownOn.map((edge) => (
            <li key={edge.id} className="rounded-field border border-base-300 p-2">
              <div className="mb-1.5 flex items-center gap-2">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${edge.status === "online" ? "bg-success" : "bg-base-content/25"}`}
                  title={edge.status || "offline"}
                />
                <span className="truncate text-sm font-medium">{edge.name || edge.edge_key}</span>
                <span className="ml-auto font-mono text-[0.65rem] text-base-content/40">{edge.last_heartbeat_ip || "no address"}</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {TARGETS.map(({ target, label, hint }) => {
                  const url = edgeDisplayUrl(target, edge.last_heartbeat_ip, hostname);
                  return url ? (
                    <a
                      key={target}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`${hint}: ${url}`}
                      className="btn btn-outline btn-xs"
                    >
                      {label}
                    </a>
                  ) : (
                    <span
                      key={target}
                      title={target === "network" ? "The Edge has not reported an address" : "Not available here"}
                      className="btn btn-outline btn-xs btn-disabled"
                    >
                      {label}
                    </span>
                  );
                })}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
