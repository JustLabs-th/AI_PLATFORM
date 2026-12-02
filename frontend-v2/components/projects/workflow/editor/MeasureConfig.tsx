"use client";

import { Info } from "lucide-react";
import { useModelVersions } from "@/hooks/useModelVersions";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";
import { resolveModelVersion } from "@/lib/workflowEditor/classCheck";
import {
  cameraNodeOptions,
  classNamesOf,
  measureCameraNode,
  measureReferenceModels,
  nodeKeyOf,
  parseScaleInput,
  scaleEntered,
  scaleFields,
  type MeasureScaleMethod,
} from "@/lib/workflowEditor/measureConfig";
import type { FlowData, FlowNode, JsonMap } from "@/lib/workflowEditor/types";
import { MeasureRoiEditor } from "./MeasureRoiEditor";

interface MeasureConfigProps {
  projectKey: string;
  nodeKey: string;
  nodes: FlowNode<FlowData>[];
  edges: EdgeWithCameras[];
  /** The workflow's own Edge; the cameras of a Cameras node belong to it. */
  workflowEdgeId: string | null;
  config: JsonMap;
  onChange: (next: JsonMap) => void;
}

const asRoi = (value: unknown): number[][] => (Array.isArray(value) ? (value as number[][]) : []);

/**
 * Image Measure node (ADR 009). The Edge runs a fixed operation on the frames
 * it already owns — first `line_distance`: the perpendicular distance from a
 * white line to the centre of a model's objects — and publishes the result to
 * `event.measurements["<node key>"]`. Pass/fail stays in the Workflow logic.
 */
export function MeasureConfig({ projectKey, nodeKey, nodes, edges, workflowEdgeId, config, onChange }: MeasureConfigProps) {
  const { versions } = useModelVersions(projectKey);
  const set = (field: string, value: unknown) => onChange({ ...config, [field]: value });

  const cameras = cameraNodeOptions(nodes, workflowEdgeId);
  const cameraNode = measureCameraNode(config, nodes, workflowEdgeId);
  const references = measureReferenceModels(nodes);
  const referenceKey = String(config.reference_model ?? "");
  const referenceNode = nodes.find((node) => node.data?.toolType === "model" && nodeKeyOf(node) === referenceKey);
  const referenceClasses = referenceNode
    ? classNamesOf(resolveModelVersion(referenceNode.data.config as JsonMap, versions)?.output_metadata)
    : [];
  const selectedClasses = Array.isArray(config.reference_classes) ? (config.reference_classes as string[]) : [];
  const centerMode = String(config.center_mode || "row");
  const scaleMethod = String(config.scale_method || "reference_height_mm") as MeasureScaleMethod;

  return (
    <div className="flex flex-col gap-3">
      <div role="alert" className="alert alert-info text-xs">
        <Info size={14} />
        <span>
          Measured on the Edge on the same frame as the model. Logic reads{" "}
          <code className="font-mono">event.measurements[&quot;{nodeKey}&quot;]</code> — check{" "}
          <code className="font-mono">found</code>, then compare <code className="font-mono">distance_mm</code> with
          your tolerance.
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Operation</legend>
          <select value="line_distance" onChange={() => set("operation", "line_distance")} className="select w-full">
            <option value="line_distance">Line to object centre distance</option>
          </select>
        </fieldset>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Camera</legend>
          <select
            value={String(config.camera_node ?? (cameraNode ? nodeKeyOf(cameraNode) : ""))}
            onChange={(e) => set("camera_node", e.target.value)}
            className="select w-full"
          >
            <option value="" disabled>
              {cameras.length === 0 ? "Add a Camera node first, or switch a camera on in Cameras" : "Select a camera"}
            </option>
            {cameras.map((camera) => (
              <option key={camera.key} value={camera.key}>
                {camera.label} ({camera.key})
              </option>
            ))}
          </select>
        </fieldset>
      </div>

      <fieldset className="fieldset rounded-box border border-base-300 p-3">
        <legend className="fieldset-legend">Line search ROI</legend>
        <MeasureRoiEditor
          projectKey={projectKey}
          cameraNode={cameraNode}
          edges={edges}
          roi={asRoi(config.roi)}
          onChange={(roi) => set("roi", roi)}
        />
      </fieldset>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Line orientation</legend>
          <select value={String(config.line_orientation || "horizontal")} onChange={(e) => set("line_orientation", e.target.value)} className="select w-full">
            <option value="horizontal">Horizontal</option>
            <option value="vertical">Vertical</option>
          </select>
        </fieldset>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Line colour</legend>
          <select value="white" onChange={() => set("line_color", "white")} className="select w-full">
            <option value="white">White (bright, unsaturated)</option>
          </select>
        </fieldset>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Max tilt (°)</legend>
          <input
            type="number"
            min={0.1}
            max={45}
            step={0.5}
            value={Number(config.max_tilt_deg ?? 5)}
            onChange={(e) => set("max_tilt_deg", Number(e.target.value) || 5)}
            className="input w-full"
          />
        </fieldset>
      </div>

      <fieldset className="fieldset">
        <legend className="fieldset-legend">Reference model</legend>
        <select
          value={referenceKey}
          onChange={(e) => onChange({ ...config, reference_model: e.target.value, reference_classes: [] })}
          className="select w-full"
        >
          <option value="" disabled>
            {references.length === 0 ? "Add a primary detect or secondary pose model" : "Select the model to measure"}
          </option>
          {references.map((model) => (
            <option key={model.key} value={model.key}>
              {model.label} ({model.key}) · {model.stage} {model.task}
            </option>
          ))}
        </select>
        <p className="label">The reference point is the median centre of this model&apos;s objects on the same frame.</p>
      </fieldset>

      {referenceClasses.length > 0 && (
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Classes to measure (none selected = all)</legend>
          <div className="flex flex-wrap gap-1.5">
            {referenceClasses.map((name) => {
              const on = selectedClasses.includes(name);
              return (
                <button
                  key={name}
                  type="button"
                  onClick={() =>
                    set("reference_classes", on ? selectedClasses.filter((c) => c !== name) : [...selectedClasses, name])
                  }
                  className={`btn btn-xs font-mono ${on ? "btn-primary" : "btn-outline"}`}
                >
                  {name}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Centre</legend>
          <select
            value={centerMode}
            onChange={(e) =>
              onChange({ ...config, center_mode: e.target.value, group_count: e.target.value === "groups" ? Number(config.group_count ?? 3) : undefined })
            }
            className="select w-full"
          >
            <option value="row">One centre for the whole row</option>
            <option value="groups">Split into groups at the widest gaps</option>
          </select>
        </fieldset>
        {centerMode === "groups" && (
          <fieldset className="fieldset">
            <legend className="fieldset-legend">Groups</legend>
            <input
              type="number"
              min={2}
              max={20}
              step={1}
              value={Number(config.group_count ?? 3)}
              onChange={(e) => set("group_count", Math.max(2, Math.min(20, Math.round(Number(e.target.value)) || 2)))}
              className="input w-full"
            />
            <p className="label">e.g. 3 for 5D1 · Q7 · 2702</p>
          </fieldset>
        )}
      </div>

      <MeasureScale config={config} method={scaleMethod} onChange={onChange} />

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Measure every N frame events</legend>
          <input
            type="number"
            min={1}
            max={1000}
            step={1}
            value={Number(config.every_n_frames ?? 1)}
            onChange={(e) => set("every_n_frames", Math.max(1, Math.min(1000, Math.round(Number(e.target.value)) || 1)))}
            className="input w-full"
          />
        </fieldset>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Time budget (ms)</legend>
          <input
            type="number"
            min={1}
            max={200}
            step={1}
            value={Number(config.budget_ms ?? 20)}
            onChange={(e) => set("budget_ms", Math.max(1, Math.min(200, Math.round(Number(e.target.value)) || 20)))}
            className="input w-full"
          />
          <p className="label">Over budget, the result is found=false, reason &quot;budget&quot;.</p>
        </fieldset>
      </div>
    </div>
  );
}

interface MeasureScaleProps {
  config: JsonMap;
  method: MeasureScaleMethod;
  onChange: (next: JsonMap) => void;
}

/** Scale method and its inputs. Every input may stay empty until the line is measured. */
function MeasureScale({ config, method, onChange }: MeasureScaleProps) {
  const fields = scaleFields(method);
  return (
    <fieldset className="fieldset rounded-box border border-base-300 p-3">
      <legend className="fieldset-legend">Scale (px → mm)</legend>
      <select value={method} onChange={(e) => onChange({ ...config, scale_method: e.target.value })} className="select w-full">
        <option value="reference_height_mm">Known height of the reference objects</option>
        <option value="mm_per_px">Fixed mm per pixel</option>
        <option value="camera">Camera geometry (Z · p / f)</option>
        <option value="none">None — pixels only</option>
      </select>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {fields.map(({ field, label, unit }) => (
          <label key={field} className="input w-full">
            <span className="label">{label}</span>
            <input
              type="number"
              min={0}
              step="any"
              placeholder="not measured"
              value={typeof config[field] === "number" ? String(config[field]) : ""}
              onChange={(e) => onChange({ ...config, [field]: parseScaleInput(e.target.value) })}
            />
            <span className="label font-mono">{unit}</span>
          </label>
        ))}
      </div>
      <p className="label">
        {method === "none"
          ? "distance_mm is always null; logic uses distance_px."
          : scaleEntered(config)
            ? "distance_mm is reported."
            : "Leave empty until measured on the line: the node still reports distance_px, and distance_mm stays null."}
      </p>
    </fieldset>
  );
}
