"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Redo2, Save, Undo2 } from "lucide-react";
import { useWorkflowEditor } from "@/hooks/useWorkflowEditor";
import { useProjectEdges } from "@/hooks/useProjectEdges";
import { useAutosave } from "@/hooks/useAutosave";
import { useUndoRedoShortcuts } from "@/hooks/useUndoRedoShortcuts";
import { NodeSetupTab } from "@/components/projects/workflow/editor/NodeSetupTab";
import { GenerateCodeTab } from "@/components/projects/workflow/editor/GenerateCodeTab";
import { DeployStatusTab } from "@/components/projects/workflow/editor/DeployStatusTab";
import { DeployDialog } from "@/components/projects/workflow/editor/DeployDialog";
import { edgeLabel } from "@/lib/workflowEdges";

type Tab = "nodes" | "code" | "status";

/**
 * Workflow editor — the current upstream UX (React Flow canvas removed
 * July 2026): a linear node list + one Python file. Node Setup + Generate
 * Code author the draft; Review & Deploy publishes an immutable version and
 * deploys it to the workflow's own Edge (one Edge, one workflow).
 */
export default function WorkflowEditorPage() {
  const { projectKey, workflowKey } = useParams<{ projectKey: string; workflowKey: string }>();
  const editor = useWorkflowEditor(projectKey, workflowKey);
  const { edges } = useProjectEdges(projectKey);
  const [tab, setTab] = useState<Tab>("nodes");
  const autosave = useAutosave({
    draft: editor.current,
    dirty: editor.dirty,
    saving: editor.saving || editor.savingNodeId !== null,
    save: editor.save,
  });
  useUndoRedoShortcuts(editor.undo, editor.redo);

  if (editor.loading) {
    return (
      <main className="flex flex-1 items-center justify-center">
        <span className="loading loading-spinner loading-lg text-primary" />
      </main>
    );
  }

  return (
    <main className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-base-300 px-6 py-3">
        <Link
          href={`/projects/${projectKey}/workflow`}
          className="flex items-center gap-1.5 text-xs text-base-content/50 hover:text-base-content"
        >
          <ArrowLeft size={13} /> Workflows
        </Link>
        <span className="text-sm font-semibold">{editor.name}</span>
        {editor.edgeId && (
          <span className="badge badge-ghost badge-sm" title="The Edge this workflow runs on">
            {edgeLabel(edges.find((e) => e.id === editor.edgeId), "Edge")}
          </span>
        )}
        {editor.dirty && (
          <span className="h-1.5 w-1.5 rounded-full bg-warning" title="Unsaved changes" />
        )}
        <div className="flex-1" />
        {editor.error && <span className="text-xs text-error">{editor.error}</span>}
        <DeployDialog
          projectKey={projectKey}
          workflowKey={workflowKey}
          workflowEdgeId={editor.edgeId}
          onEdgeAssigned={editor.setEdgeId}
          nodes={editor.nodes}
          edges={edges}
          codeSource={editor.codeSource}
          dirty={editor.dirty}
          serialize={editor.serialize}
          onSaveDraft={editor.save}
          onPublished={editor.syncUpdatedAt}
        />
        <div className="join">
          <button
            type="button"
            onClick={editor.undo}
            disabled={!editor.canUndo}
            className="btn btn-ghost btn-sm join-item"
            title="Undo (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            onClick={editor.redo}
            disabled={!editor.canRedo}
            className="btn btn-ghost btn-sm join-item"
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
          >
            <Redo2 size={14} />
          </button>
        </div>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-base-content/70">
          <input
            type="checkbox"
            checked={autosave.enabled}
            onChange={autosave.toggle}
            className="toggle toggle-primary toggle-xs"
          />
          Autosave
        </label>
        <button
          type="button"
          onClick={() => void editor.save()}
          disabled={!editor.dirty || editor.saving}
          className="btn btn-outline btn-sm"
        >
          {editor.saving ? <span className="loading loading-spinner loading-xs" /> : <Save size={14} />}
          Save draft
        </button>
      </div>

      <div role="tablist" className="tabs tabs-border px-6 pt-3">
        <button
          type="button"
          role="tab"
          onClick={() => setTab("nodes")}
          className={`tab ${tab === "nodes" ? "tab-active" : ""}`}
        >
          Node Setup
        </button>
        <button
          type="button"
          role="tab"
          onClick={() => setTab("code")}
          className={`tab ${tab === "code" ? "tab-active" : ""}`}
        >
          Generate Code
        </button>
        <button
          type="button"
          role="tab"
          onClick={() => setTab("status")}
          className={`tab ${tab === "status" ? "tab-active" : ""}`}
        >
          Deploy Status
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        {tab === "nodes" ? (
          <NodeSetupTab
            projectKey={projectKey}
            tools={editor.tools}
            nodes={editor.nodes}
            edges={edges}
            workflowEdgeId={editor.edgeId}
            onAddNode={editor.addNode}
            onUpdateConfig={editor.updateNodeConfig}
            onRemoveNode={editor.removeNode}
            onReplaceNodes={editor.replaceNodes}
            unsavedNodeIds={editor.unsavedNodeIds}
            nodeErrors={editor.nodeErrors}
            validated={editor.validated}
            savingNodeId={editor.savingNodeId}
            onSaveNode={editor.saveNode}
          />
        ) : tab === "code" ? (
          <GenerateCodeTab
            projectKey={projectKey}
            workflowKey={workflowKey}
            code={editor.codeSource}
            onCodeChange={editor.setCodeSource}
            extraLogic={editor.extraLogic}
            onExtraLogicChange={editor.setExtraLogic}
            dirty={editor.dirty}
            saving={editor.saving}
            onSave={editor.save}
          />
        ) : (
          <DeployStatusTab projectKey={projectKey} workflowKey={workflowKey} active={tab === "status"} />
        )}
      </div>
    </main>
  );
}
