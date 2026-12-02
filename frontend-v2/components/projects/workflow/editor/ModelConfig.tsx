"use client";

import { Info } from "lucide-react";
import { useModelVersions } from "@/hooks/useModelVersions";
import { resolveModelVersion } from "@/lib/workflowEditor/classCheck";
import type { FlowData, FlowNode } from "@/lib/workflowEditor/types";

// Empty model_key means "use this project's latest trained model version" —
// resolved fresh by ai-service on every Edge download request, not baked
// into the published definition. A non-empty value pins a model_version_id,
// resolved once and never silently swapped out from under the author.
const LATEST_MODEL_VALUE = "";

interface ModelConfigProps {
  projectKey: string;
  nodeKey: string;
  nodes: FlowNode<FlowData>[];
  config: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
}

/** Ported from frontend's `ModelToolProperties.tsx` — a Model node is either the Workflow's one
 * "primary" (continuous) detector or one of up to three "secondary" (conditionally-triggered)
 * models sharing the same decoded frame. */
export function ModelConfig({ projectKey, nodeKey, nodes, config, onChange }: ModelConfigProps) {
  const { versions } = useModelVersions(projectKey);

  const stage = String(config.stage || "primary");
  const task = String(config.task || "detect");
  const compatibleModels = versions.filter((m) => (m.task_type || "detect") === task);
  const selectedModel = resolveModelVersion(config, versions);
  const classNames = Array.isArray(selectedModel?.output_metadata?.class_names)
    ? (selectedModel!.output_metadata!.class_names as unknown[]).filter(
        (n): n is string => typeof n === "string" && Boolean(n.trim())
      )
    : [];
  const primaryModels = nodes.filter((n) => {
    const key = String(n.data?.nodeKey || n.data?.tool_key || n.id || "");
    const nodeConfig = n.data.config as Record<string, unknown> | undefined;
    // Only a detect primary publishes classes a secondary model can be triggered by.
    return (
      n.data.toolType === "model" &&
      key !== nodeKey &&
      String(nodeConfig?.stage || "primary") === "primary" &&
      String(nodeConfig?.task || "detect") === "detect"
    );
  });

  const patch = (next: Record<string, unknown>) => onChange({ ...config, ...next });
  const setField = (field: string, value: unknown) => patch({ [field]: value });

  return (
    <div className="flex flex-col gap-3">
      <div role="alert" className="alert alert-info text-xs">
        <Info size={14} />
        <span>
          The primary model (detection or pose) runs continuously. A secondary model reuses the
          same decoded frame and runs only during its trigger window.
        </span>
      </div>

      <fieldset className="fieldset">
        <legend className="fieldset-legend">Pipeline Stage</legend>
        <select
          value={stage}
          onChange={(e) =>
            patch(
              e.target.value === "primary"
                ? {
                    stage: "primary",
                    // A primary model may be any supported task; tracking only applies to detect.
                    task,
                    track: task === "detect" && Boolean(config.track),
                    trigger_model: undefined,
                    trigger_classes: undefined,
                    operate_on: undefined,
                    class_names: undefined,
                  }
                : { stage: "secondary", task: config.task || "pose", track: false, operate_on: "full_frame" }
            )
          }
          className="select w-full"
        >
          <option value="primary">Primary — continuous detection</option>
          <option value="secondary">Secondary — conditional inference</option>
        </select>
        <p className="label">A Workflow has exactly one primary model and up to three secondary models.</p>
      </fieldset>

      {task === "detect" && (
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Model Classes (read only)</legend>
          <input type="text" readOnly value={classNames.join(", ")} className="input w-full" />
          <p className="label">
            {selectedModel
              ? classNames.length > 0
                ? `${classNames.length} classes loaded from model version ${selectedModel.version_num}.`
                : "This model has no class metadata and cannot be deployed."
              : "Select a model to load its immutable class names."}
          </p>
        </fieldset>
      )}

      <fieldset className="fieldset">
        <legend className="fieldset-legend">Model Task</legend>
        <select
          value={task}
          onChange={(e) => {
            const nextTask = e.target.value;
            patch({
              task: nextTask,
              model_key: "",
              track: false,
              class_names: undefined,
              operate_on: stage === "primary" ? undefined : nextTask === "pose" ? "full_frame" : config.operate_on,
            });
          }}
          className="select w-full"
        >
          <option value="detect">Object Detection</option>
          <option value="pose">Pose Estimation</option>
        </select>
        <p className="label">
          {stage === "primary"
            ? "The primary model runs on every frame. The selected artifact must have the same task."
            : "The selected artifact must have the same task."}
        </p>
      </fieldset>

      <fieldset className="fieldset">
        <legend className="fieldset-legend">Model</legend>
        <select
          value={String(config.model_key ?? LATEST_MODEL_VALUE)}
          onChange={(e) => patch({ model_key: e.target.value, class_names: undefined })}
          className="select w-full"
        >
          <option value={LATEST_MODEL_VALUE}>Latest {task} version (auto-updates)</option>
          {compatibleModels.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name || `Version ${m.version_num}`}
              {m.is_pretrained ? " · Pretrained" : ""}
            </option>
          ))}
        </select>
        <p className="label">
          {compatibleModels.length === 0
            ? `This project has no ${task} model versions yet.`
            : "Pick a specific version to pin it, or leave on Latest to always run this project's newest trained model."}
        </p>
      </fieldset>

      {stage === "secondary" && (
        <>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">Triggered By Model</legend>
            <select
              value={String(config.trigger_model ?? "")}
              onChange={(e) => setField("trigger_model", e.target.value)}
              className="select w-full"
            >
              <option value="" disabled>
                Select primary model
              </option>
              {primaryModels.map((n) => {
                const key = String(n.data.nodeKey || n.data.tool_key || n.id);
                return (
                  <option key={key} value={key}>
                    {String(n.data.label || key)} ({key})
                  </option>
                );
              })}
            </select>
            <p className="label">Secondary inference activates when this primary model detects a trigger class.</p>
          </fieldset>

          <label className="input w-full">
            <span className="label">Trigger Classes</span>
            <input
              type="text"
              value={Array.isArray(config.trigger_classes) ? (config.trigger_classes as string[]).join(", ") : ""}
              onChange={(e) =>
                setField(
                  "trigger_classes",
                  e.target.value.split(",").map((v) => v.trim()).filter(Boolean)
                )
              }
            />
          </label>
          <p className="-mt-2 text-xs text-base-content/50">Comma-separated primary class names, for example stacked_pallet.</p>

          <label className="input w-full">
            <span className="label">Activation Window (ms)</span>
            <input
              type="number"
              min={250}
              max={60000}
              step={250}
              value={Number(config.activation_ms ?? 5000)}
              onChange={(e) =>
                setField("activation_ms", Math.max(250, Math.min(60000, Math.round(Number(e.target.value)) || 5000)))
              }
            />
          </label>
          <p className="-mt-2 text-xs text-base-content/50">The window extends whenever the primary trigger is seen again.</p>
        </>
      )}

      <label className="input w-full">
        <span className="label">Confidence Threshold</span>
        <input
          type="number"
          min={0.01}
          max={1.0}
          step={0.05}
          value={Number(config.confidence ?? 0.5)}
          onChange={(e) => setField("confidence", Math.max(0.01, Math.min(1.0, Number(e.target.value) || 0.5)))}
        />
      </label>
      <p className="-mt-2 text-xs text-base-content/50">Minimum confidence score to include detections (0.1 to 0.95)</p>

      <label className="input w-full">
        <span className="label">IoU Threshold</span>
        <input
          type="number"
          min={0.01}
          max={1.0}
          step={0.05}
          value={Number(config.iou ?? 0.45)}
          onChange={(e) => setField("iou", Math.max(0.01, Math.min(1.0, Number(e.target.value) || 0.45)))}
        />
      </label>
      <p className="-mt-2 text-xs text-base-content/50">NMS overlap threshold — lower values remove more duplicate/overlapping boxes</p>

      <label className="input w-full">
        <span className="label">Max Detections</span>
        <input
          type="number"
          min={1}
          max={task === "pose" ? 10 : 1000}
          step={1}
          value={Number(config.max_det ?? (task === "pose" ? 10 : 300))}
          onChange={(e) => {
            const limit = task === "pose" ? 10 : 1000;
            setField("max_det", Math.max(1, Math.min(limit, Math.round(Number(e.target.value)) || limit)));
          }}
        />
      </label>
      <p className="-mt-2 text-xs text-base-content/50">
        {task === "pose" ? "Maximum people kept per frame (platform limit: 10)." : "Maximum detections kept per frame."}
      </p>

      <label className="input w-full">
        <span className="label">Run Inference Every N Frames</span>
        <input
          type="number"
          min={1}
          max={30}
          step={1}
          value={Number(config.every_n_frames ?? 1)}
          onChange={(e) => {
            const every = Math.max(1, Math.min(30, Math.round(Number(e.target.value)) || 1));
            setField("every_n_frames", every <= 1 ? undefined : every);
          }}
        />
      </label>
      <p className="-mt-2 text-xs text-base-content/50">
        1 runs the model on every frame. 3 runs it on one frame in three, which cuts GPU load about
        3x; the result is held on screen between runs. Use it when many cameras share one Edge.
      </p>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={Boolean(config.track)}
          disabled={task === "pose"}
          onChange={(e) => setField("track", e.target.checked)}
          className="toggle toggle-primary toggle-sm"
        />
        Enable Object Tracking
      </label>

      {stage === "primary" && Boolean(config.track) && (
        <>
          <div role="alert" className="alert alert-info text-xs">
            <Info size={14} />
            <span>
              Each detection gets a persistent <code className="font-mono">track_id</code> that
              follows the same object across frames on this node (ByteTrack), useful for counting
              or dwell-time logic.
            </span>
          </div>

          <label className="input w-full">
            <span className="label">Min Consecutive Frames</span>
            <input
              type="number"
              min={1}
              max={30}
              step={1}
              value={Number(config.min_track_frames ?? 1)}
              onChange={(e) => setField("min_track_frames", Math.max(1, Math.min(30, Math.round(Number(e.target.value)) || 1)))}
            />
          </label>
          <p className="-mt-2 text-xs text-base-content/50">
            A tracked object must appear this many frames in a row before it&apos;s reported —
            filters out single-frame flicker/false positives (1 = report immediately)
          </p>

          <label className="input w-full">
            <span className="label">Confidence Smoothing Window</span>
            <input
              type="number"
              min={1}
              max={10}
              step={1}
              value={Number(config.confidence_smoothing_window ?? 1)}
              onChange={(e) =>
                setField("confidence_smoothing_window", Math.max(1, Math.min(10, Math.round(Number(e.target.value)) || 1)))
              }
            />
          </label>
          <p className="-mt-2 text-xs text-base-content/50">
            Reports the average confidence over the last N frames for each tracked object, instead
            of just the current frame (1 = no smoothing)
          </p>
        </>
      )}
    </div>
  );
}
