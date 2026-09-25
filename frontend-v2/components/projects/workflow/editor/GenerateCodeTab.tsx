"use client";

import { useState } from "react";
import Editor from "@monaco-editor/react";
import { Copy, HelpCircle, Save, Sparkles } from "lucide-react";
import { generateQuickSetupCode } from "@/lib/workflowApi";
import { useTheme } from "@/hooks/useTheme";
import { useLogicContext } from "@/hooks/useLogicContext";
import { LogicContextPanel } from "@/components/projects/workflow/editor/LogicContextPanel";

const MAIN_TEMPLATE = `"""Business logic for metadata produced by DeepStream.

Return an EventLog to record an Event, or return None to ignore the event.
Do not decode video or run the model here; DeepStream already did that work.
"""

def main(event):
    if event.get("transition") != "entered":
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
  code: string;
  onCodeChange: (code: string) => void;
  extraLogic: string;
  onExtraLogicChange: (text: string) => void;
  dirty: boolean;
  saving: boolean;
  /** Saves the draft; resolves false when saving failed. */
  onSave: () => Promise<boolean>;
}

export function GenerateCodeTab({
  projectKey,
  workflowKey,
  code,
  onCodeChange,
  extraLogic,
  onExtraLogicChange,
  dirty,
  saving,
  onSave,
}: GenerateCodeTabProps) {
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [genNote, setGenNote] = useState<string | null>(null);
  const [genWarnings, setGenWarnings] = useState<string[]>([]);
  const [guideOpen, setGuideOpen] = useState(false);
  const { mode } = useTheme();
  const logic = useLogicContext(projectKey, workflowKey);

  const guidePrompt = logic.description
    ? `${logic.description.guide_prompt}\n## Requirement\n${extraLogic || "Describe what should produce an Event."}`
    : "";

  const saveDraft = async () => {
    const saved = await onSave();
    if (saved) void logic.refresh();
    return saved;
  };

  // The generator reads the saved draft's Node Setup, so unsaved changes are
  // saved first — otherwise it would write code for the previous setup.
  const generate = async () => {
    if (!extraLogic.trim() || generating) return;
    setGenerating(true);
    setGenError(null);
    setGenNote(null);
    setGenWarnings([]);
    try {
      if (dirty && !(await saveDraft())) {
        setGenError("Could not save the draft, so nothing was generated. Fix the save error and try again.");
        return;
      }
      const res = await generateQuickSetupCode(projectKey, workflowKey, { extraLogic });
      if (res.code) onCodeChange(res.code);
      setGenNote(res.explanation || "Generated.");
      setGenWarnings(res.warnings ?? []);
    } catch (err) {
      setGenError(err instanceof Error ? err.message : "Code generation failed.");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="flex w-full max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Python business logic</p>
          <p className="text-xs text-base-content/55">
            One Python file receives metadata from DeepStream. Frames and model inference stay in the
            native pipeline. It&apos;s saved and published with this workflow.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void saveDraft()}
          disabled={!dirty || saving}
          className="btn btn-outline btn-sm"
        >
          {saving ? <span className="loading loading-spinner loading-xs" /> : <Save size={14} />}
          {dirty ? "Save draft" : "Saved"}
        </button>
      </div>

      {dirty && (
        <div role="alert" className="alert alert-warning py-2 text-xs">
          <span>
            Unsaved changes. The generator reads the saved Node Setup, so Generate logic saves the draft
            first.
          </span>
        </div>
      )}

      <LogicContextPanel
        context={logic.description?.context ?? null}
        loading={logic.loading}
        error={logic.error}
        onRefresh={() => void logic.refresh()}
      />

      <div className="rounded-box border border-base-300 bg-base-100 p-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-base-content/60">Describe the event logic</span>
          <textarea
            rows={3}
            maxLength={2000}
            value={extraLogic}
            onChange={(e) => onExtraLogicChange(e.target.value)}
            placeholder="e.g. Read the size mark text left to right and record an Event when it has at least 6 characters."
            className="textarea w-full text-sm"
          />
          <span className="text-[0.7rem] text-base-content/40">
            {extraLogic.length}/2000 · the generator only uses this workflow&apos;s saved Node Setup.
          </span>
        </label>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void generate()}
            disabled={generating || saving || !extraLogic.trim()}
            className="btn btn-primary btn-sm"
          >
            {generating ? <span className="loading loading-spinner loading-xs" /> : <Sparkles size={14} />}
            Generate logic
          </button>
          <button type="button" onClick={() => onCodeChange(MAIN_TEMPLATE)} className="btn btn-ghost btn-sm">
            Insert template
          </button>
          <button type="button" onClick={() => setGuideOpen(true)} className="btn btn-ghost btn-sm">
            <HelpCircle size={14} /> AI coding guide
          </button>
        </div>
        {genError && (
          <div role="alert" className="alert alert-error mt-2 py-2 text-sm">
            <span className="break-words">{genError}</span>
          </div>
        )}
        {genNote && (
          <div role="alert" className="alert alert-success mt-2 py-2 text-sm">
            <span>{genNote}</span>
          </div>
        )}
        {genWarnings.length > 0 && (
          <ul className="mt-2 flex list-disc flex-col gap-0.5 pl-5 text-xs text-base-content/70">
            {genWarnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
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
            Paste this prompt into GPT / Claude / Gemini, then paste the returned Python into main.py. It
            carries this workflow&apos;s saved Node Setup — the same contract the built-in generator uses.
          </p>
          {guidePrompt ? (
            <pre className="mt-3 max-h-96 overflow-auto rounded-field bg-base-200/60 p-3 font-mono text-[0.7rem] whitespace-pre-wrap">
              {guidePrompt}
            </pre>
          ) : (
            <p className="mt-3 text-sm text-base-content/60">
              {logic.error ?? "Loading the workflow's Node Setup…"}
            </p>
          )}
          <div className="modal-action">
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(guidePrompt)}
              disabled={!guidePrompt}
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
