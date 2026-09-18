"use client";

import { useState } from "react";
import Editor from "@monaco-editor/react";
import { Copy, HelpCircle, Sparkles } from "lucide-react";
import { generateQuickSetupCode } from "@/lib/workflowApi";
import { useTheme } from "@/hooks/useTheme";
import type { FlowData, FlowNode } from "@/lib/workflowEditor/types";

const MAIN_TEMPLATE = `"""Business logic for metadata produced by DeepStream.

Return an EventLog to record an Event, or return None to ignore the event.
Do not decode video or run the model here; DeepStream already did that work.
"""

def main(event):
    if event.class_name != "motortruck":
        return None
    if event.transition != "entered":
        return None

    return EventLog(
        payload=event.to_dict(),
        evidence=Evidence(
            snapshot=True,
            object_crop=True,
            video_before_sec=5,
            video_after_sec=5,
        ),
    )
`;

interface GenerateCodeTabProps {
  projectKey: string;
  workflowKey: string;
  nodes: FlowNode<FlowData>[];
  code: string;
  onCodeChange: (code: string) => void;
  extraLogic: string;
  onExtraLogicChange: (text: string) => void;
}

export function GenerateCodeTab({
  projectKey,
  workflowKey,
  nodes,
  code,
  onCodeChange,
  extraLogic,
  onExtraLogicChange,
}: GenerateCodeTabProps) {
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genNote, setGenNote] = useState<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const { mode } = useTheme();

  const modelKeys = nodes
    .filter((n) => n.data.toolType === "model")
    .map((n) => String(n.data.nodeKey || n.data.tool_key || n.id));

  const aiPrompt = `Write production-safe Python business logic for an Edge Vision workflow.

RUNTIME CONTRACT
- DeepStream already performs camera decode, TensorRT inference, tracking and zone detection.
- Implement exactly: def main(event):
- event is EventMetadata with typed attribute access; never open a camera or run a model.
- Return None to ignore an event.
- Return EventLog(payload={...}, evidence=Evidence(...)) to record one Event with optional evidence.
- No infinite loops, threads, subprocesses, network servers, eval or exec. Keep state bounded.
- The source must be a complete Python file with no Markdown fences.

EVENT FIELDS
event.camera_key: str, event.track_id: int, event.class_id: int, event.class_name: str,
event.confidence: float, event.bbox: list[float], event.zone_id: str, event.zone_name: str,
event.inside: bool, event.transition: str, event.occurred_at: str

CORRELATED MODEL RESULTS
${modelKeys.length ? modelKeys.map((k) => `event.models["${k}"].objects: list of { track_id, class_id, class_name, confidence, bbox }`).join("\n") : "No Model nodes are configured."}

USER REQUIREMENT
${extraLogic || "Describe what should produce an Event."}`;

  const generate = async () => {
    if (!extraLogic.trim() || generating) return;
    setGenerating(true);
    setGenError(null);
    setGenNote(null);
    try {
      const res = await generateQuickSetupCode(projectKey, workflowKey, { extraLogic });
      if (res.code) onCodeChange(res.code);
      setGenNote(res.explanation || (res.warnings?.length ? res.warnings.join(" · ") : "Generated."));
    } catch (err) {
      setGenError(err instanceof Error ? err.message : "Code generation failed.");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="flex w-full max-w-6xl flex-col gap-4">
      <div>
        <p className="text-sm font-semibold">Python business logic</p>
        <p className="text-xs text-base-content/55">
          One Python file receives metadata from DeepStream. Frames and model inference stay in the
          native pipeline. It&apos;s saved and published with this workflow.
        </p>
      </div>

      <div className="rounded-box border border-base-300 bg-base-100 p-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-base-content/60">Describe the event logic</span>
          <textarea
            rows={3}
            maxLength={2000}
            value={extraLogic}
            onChange={(e) => onExtraLogicChange(e.target.value)}
            placeholder="e.g. Record an NG Event when a chemical spill is detected inside the configured ROI, with snapshot + object crop evidence."
            className="textarea w-full text-sm"
          />
          <span className="text-[0.7rem] text-base-content/40">
            {extraLogic.length}/2000 · the generator only uses this workflow&apos;s existing metadata.
          </span>
        </label>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void generate()}
            disabled={generating || !extraLogic.trim()}
            className="btn btn-primary btn-sm"
          >
            {generating ? <span className="loading loading-spinner loading-xs" /> : <Sparkles size={14} />}
            Generate logic
          </button>
          <button
            type="button"
            onClick={() => onCodeChange(MAIN_TEMPLATE)}
            className="btn btn-ghost btn-sm"
          >
            Insert template
          </button>
          <button
            type="button"
            onClick={() => setGuideOpen(true)}
            className="btn btn-ghost btn-sm"
          >
            <HelpCircle size={14} /> AI coding guide
          </button>
        </div>
        {genError && (
          <div role="alert" className="alert alert-error mt-2 py-2 text-sm">
            <span>{genError}</span>
          </div>
        )}
        {genNote && (
          <div role="alert" className="alert alert-success mt-2 py-2 text-sm">
            <span>{genNote}</span>
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-box border border-base-300">
        <div className="flex items-center justify-between border-b border-base-300 bg-base-200/50 px-3 py-1.5">
          <span className="font-mono text-xs font-semibold">main.py</span>
          <button
            type="button"
            onClick={() => void navigator.clipboard?.writeText(code)}
            className="btn btn-ghost btn-xs"
          >
            <Copy size={12} /> Copy
          </button>
        </div>
        <Editor
          // A fixed pixel height either wasted space on a tall monitor or
          // ran past the fold on a short/split one — clamp to a fraction of
          // the viewport instead, between a floor that still fits a few
          // lines and a ceiling that doesn't dwarf everything else on the
          // tab. Monaco resizes its internal layout on container resize
          // automatically, so this alone is enough to make it responsive.
          height="clamp(260px, 55vh, 640px)"
          language="python"
          value={code}
          onChange={(value) => onCodeChange(value ?? "")}
          theme={mode === "dark" ? "vs-dark" : "light"}
          options={{
            minimap: { enabled: false },
            fontSize: 13,
            fontFamily: "var(--font-mono, ui-monospace, monospace)",
            tabSize: 4,
            insertSpaces: true,
            scrollBeyondLastLine: false,
            wordWrap: "on",
          }}
          loading={
            <div className="flex h-[clamp(260px,55vh,640px)] items-center justify-center bg-base-100">
              <span className="loading loading-spinner text-primary" />
            </div>
          }
        />
      </div>

      <dialog className="modal" open={guideOpen} onClose={() => setGuideOpen(false)}>
        <div className="modal-box max-w-2xl">
          <h3 className="text-base font-semibold">Generate compatible Python with any AI</h3>
          <p className="mt-1 text-sm text-base-content/60">
            Paste this prompt into GPT / Claude / Gemini, then paste the returned Python into
            main.py. The server validator rejects unsupported imports and a wrong `main` signature.
          </p>
          <pre className="mt-3 max-h-96 overflow-auto rounded-field bg-base-200/60 p-3 font-mono text-[0.7rem] whitespace-pre-wrap">
            {aiPrompt}
          </pre>
          <div className="modal-action">
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(aiPrompt)}
              className="btn btn-primary btn-sm"
            >
              <Copy size={14} /> Copy prompt
            </button>
            <button type="button" onClick={() => setGuideOpen(false)} className="btn btn-ghost btn-sm">
              Close
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button aria-label="Close">close</button>
        </form>
      </dialog>
    </div>
  );
}
