"use client";

import type { ReactNode } from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import type { LogicContext } from "@/lib/workflowApi";

interface LogicContextPanelProps {
  context: LogicContext | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}

/**
 * Shows exactly what logic generation relies on for the saved draft — the
 * resolved model classes, tracking, zones, event kinds and connected tools —
 * so a missing or wrong Node Setup is visible before generating.
 */
export function LogicContextPanel({ context, loading, error, onRefresh }: LogicContextPanelProps) {
  return (
    <details className="collapse collapse-arrow rounded-box border border-base-300 bg-base-100" open>
      <summary className="collapse-title min-h-0 py-2.5 text-sm font-semibold">
        What the generator sees
        {context && context.warnings.length > 0 && (
          <span className="badge badge-warning badge-sm ml-2">{context.warnings.length} to check</span>
        )}
      </summary>
      <div className="collapse-content flex flex-col gap-3 text-xs">
        <div className="flex items-center gap-2 text-base-content/55">
          <span>From the saved draft.</span>
          <button type="button" onClick={onRefresh} disabled={loading} className="btn btn-ghost btn-xs">
            {loading ? <span className="loading loading-spinner loading-xs" /> : <RefreshCw size={12} />}
            Refresh
          </button>
        </div>
        {error && (
          <div role="alert" className="alert alert-error py-2 text-xs">
            <span>{error}</span>
          </div>
        )}
        {context && <ContextDetails context={context} />}
      </div>
    </details>
  );
}

function ContextDetails({ context }: { context: LogicContext }) {
  const zones = context.cameras.flatMap((camera) => camera.zones.map((zone) => ({ camera: camera.node_key, ...zone })));
  return (
    <>
      <Row label="Event kinds">
        {context.event_kinds.length === 0 ? (
          <span className="text-base-content/55">none — main(event) is never called</span>
        ) : (
          context.event_kinds.map((kind) => (
            <span key={kind.name} className="badge badge-ghost badge-sm font-mono" title={kind.description}>
              {kind.name}
            </span>
          ))
        )}
      </Row>

      {context.models.map((model) => (
        <Row key={model.node_key} label={<span className="font-mono">{model.node_key}</span>}>
          <span>
            {model.stage === "secondary" ? `secondary ${model.task}` : model.task === "pose" ? "primary pose" : "primary detection"} ·{" "}
            {model.resolved ? `${model.model_name || "model"} v${model.model_version}` : "version unresolved"} ·
            tracking {model.tracking ? "on" : "off"}
          </span>
          {model.class_names.length > 0 && (
            <div className="flex w-full flex-wrap gap-1">
              {model.class_names.map((name) => (
                <span key={name} className="badge badge-outline badge-xs font-mono">
                  {name}
                </span>
              ))}
            </div>
          )}
        </Row>
      ))}

      {(context.measures ?? []).map((measure) => (
        <Row key={measure.node_key} label={<span className="font-mono">{measure.node_key}</span>}>
          <span>
            {measure.operation} on <span className="font-mono">{measure.reference_model}</span> ·{" "}
            {measure.center_mode === "groups" ? `${measure.group_count} groups` : "row"} ·{" "}
            {measure.scale_entered ? "distance_mm" : "distance_px only (scale not entered)"}
          </span>
        </Row>
      ))}

      <Row label="Zones">
        {zones.length === 0 ? (
          <span className="text-base-content/55">none configured</span>
        ) : (
          zones.map((zone) => (
            <span key={`${zone.camera}-${zone.id}`} className="badge badge-ghost badge-sm">
              {zone.name} <span className="font-mono text-base-content/50">({zone.trigger_mode})</span>
            </span>
          ))
        )}
      </Row>

      <Row label="Event output">
        {context.events.length === 0 ? (
          <span className="text-base-content/55">no Event Output node</span>
        ) : (
          context.events.map((event) => (
            <span key={event.node_key} className="font-mono">
              {event.event_type || "(no event_type)"}
            </span>
          ))
        )}
      </Row>

      <Row label="Tools">
        {context.tools.length === 0 ? (
          <span className="text-base-content/55">tools.logs only</span>
        ) : (
          context.tools.map((tool) => (
            <span key={tool.node_key} className="badge badge-ghost badge-sm font-mono">
              {tool.tool_type}: {tool.node_key}
            </span>
          ))
        )}
      </Row>

      {context.warnings.length > 0 && (
        <div role="alert" className="alert alert-warning items-start py-2 text-xs">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <ul className="flex flex-col gap-0.5">
            {context.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Row({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3">
      <span className="w-28 shrink-0 text-base-content/55">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}
