"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Rocket, TriangleAlert } from "lucide-react";
import {
  createDeployment,
  getWorkflow,
  listWorkflows,
  listWorkflowVersions,
  publishWorkflowVersion,
  setWorkflowEdge,
  validateWorkflowDefinition,
  type WorkflowVersion,
} from "@/lib/workflowApi";
import { listModelVersions } from "@/lib/modelsApi";
import { findUnknownClassNames } from "@/lib/workflowEditor/classCheck";
import { camerasProblems } from "@/lib/workflowEditor/cameras";
import { secretReferences } from "@/lib/workflowEditor/secretBindings";
import { edgeLabel, freeEdges } from "@/lib/workflowEdges";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";
import type { FlowData, FlowNode } from "@/lib/workflowEditor/types";

interface DeployDialogProps {
  projectKey: string;
  workflowKey: string;
  /** The workflow's own Edge (one Edge, one workflow). Null only for a workflow made before the rule. */
  workflowEdgeId: string | null;
  /** Called once a legacy workflow has been given its Edge. */
  onEdgeAssigned: (edgeId: string) => void;
  nodes: FlowNode<FlowData>[];
  edges: EdgeWithCameras[];
  codeSource: string;
  dirty: boolean;
  serialize: () => unknown;
  /** Saves the draft; resolves false when saving failed. */
  onSaveDraft: () => Promise<boolean>;
  onPublished: (updatedAt: string) => void;
}

type Step = "assign" | "review" | "done";

function validationMessage(errors: unknown[]): string {
  return (
    errors
      .map((item) => {
        if (!item || typeof item !== "object") return String(item);
        const issue = item as { field?: string; message?: string };
        return [issue.field, issue.message].filter(Boolean).join(": ");
      })
      .join(" · ") || "Automation validation failed."
  );
}

/**
 * Review & Deploy. The version step is **prepared automatically**, not
 * picked by hand — matching `frontend`'s real `openDeploy()`: validate the
 * current definition, save the draft if dirty, and publish a new version
 * whenever the draft differs from the latest published one (or is dirty),
 * so Deploy always ships what's actually on screen rather than whatever
 * version happened to be selected.
 *
 * One Edge, one workflow: the deployment always runs on the workflow's own Edge and each Camera
 * node already names its camera in Node Setup, so there is no Edge or camera choice here. Only a
 * workflow without an Edge (one made before that rule, or one whose Edge was cleared) is asked to
 * take a free one first.
 */
export function DeployDialog({
  projectKey,
  workflowKey,
  workflowEdgeId,
  onEdgeAssigned,
  nodes,
  edges,
  codeSource,
  dirty,
  serialize,
  onSaveDraft,
  onPublished,
}: DeployDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<Step>("review");
  const [preparing, setPreparing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [versions, setVersions] = useState<WorkflowVersion[]>([]);
  const [versionId, setVersionId] = useState("");
  // Legacy workflow only: the free Edges it can take, and the one chosen.
  const [freeChoices, setFreeChoices] = useState<EdgeWithCameras[]>([]);
  const [assignChoice, setAssignChoice] = useState("");
  // Deploy-time secret values: kept only while the dialog is open and cleared
  // on open/close/success. Never persisted or logged; the API never returns them.
  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  // Populated once preparation succeeds — a non-blocking heads-up, not a
  // deploy-blocking validation (see classCheck.ts for why this is a
  // heuristic, not a real Python parse).
  const [unknownClassNames, setUnknownClassNames] = useState<string[]>([]);

  // Camera nodes that read an Edge camera but have no camera chosen yet; Deploy would be refused.
  const camerasWithoutChoice = nodes.filter((n) => {
    if (n.data.toolType !== "camera") return false;
    const config = (n.data.config ?? {}) as Record<string, unknown>;
    return config.connection_mode !== "direct_rtsp" && !config.camera_key;
  });
  const edge = edges.find((e) => e.id === workflowEdgeId);
  // The Cameras node (ADR 012): at least one camera on, and every camera on still reported by the Edge.
  const cameraProblems = nodes
    .filter((n) => n.data.toolType === "cameras")
    .flatMap((n) => camerasProblems(n.data.config as Record<string, unknown> | undefined, edge?.cameras ?? []));
  // ${KEY} references in the version being deployed; each needs a value.
  const secretKeys = secretReferences(versions.find((v) => v.id === versionId)?.definition_json);
  const missingSecrets = secretKeys.filter((key) => !secretValues[key]);

  const prepare = async () => {
    setPreparing(true);
    try {
      const definition = serialize();
      const validation = await validateWorkflowDefinition(projectKey, workflowKey, definition);
      const validationErrors = Array.isArray(validation.errors) ? validation.errors : [];
      if (!validation.valid || validationErrors.length > 0) {
        setError(validationMessage(validationErrors));
        return;
      }

      if (dirty && !(await onSaveDraft())) {
        setError("Could not save the draft, so nothing was published. Fix the save error and try again.");
        return;
      }

      let versionList = await listWorkflowVersions(projectKey, workflowKey);
      const latestPublished = [...versionList].sort((a, b) => b.version_num - a.version_num)[0];
      const definitionChanged =
        !latestPublished || JSON.stringify(latestPublished.definition_json) !== JSON.stringify(definition);
      if (dirty || definitionChanged) {
        const published = await publishWorkflowVersion(projectKey, workflowKey, {
          definition_json: definition,
          change_note: "Published automatically for deployment",
        });
        versionList = [published, ...versionList.filter((v) => v.id !== published.id)];
        // Publishing bumps the workflow row's own optimistic-lock
        // timestamp on the backend — re-sync it into the editor so the
        // next Save Draft doesn't get a false 409 "changed elsewhere".
        const latestWorkflow = await getWorkflow(projectKey, workflowKey);
        onPublished(latestWorkflow.updated_at);
      }
      const ordered = [...versionList].sort((a, b) => b.version_num - a.version_num);
      setVersions(ordered);
      setVersionId(ordered[0]?.id ?? "");

      const modelVersions = await listModelVersions(projectKey);
      setUnknownClassNames(findUnknownClassNames(codeSource, nodes, modelVersions));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to prepare deployment.");
    } finally {
      setPreparing(false);
    }
  };

  const open = async () => {
    setError(null);
    setSecretValues({});
    setVersionId("");
    setVersions([]);
    setUnknownClassNames([]);
    setAssignChoice("");
    if (workflowEdgeId) {
      setStep("review");
      dialogRef.current?.showModal();
      await prepare();
      return;
    }
    // Legacy workflow: it needs its Edge before anything is published, because publishing pins the
    // Camera nodes to the workflow's Edge.
    setStep("assign");
    setPreparing(true);
    dialogRef.current?.showModal();
    try {
      const all = await listWorkflows(projectKey);
      const free = freeEdges(edges, all);
      setFreeChoices(free);
      if (free.length === 1) setAssignChoice(free[0].id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load the free Edges.");
    } finally {
      setPreparing(false);
    }
  };

  const assign = async () => {
    if (!assignChoice || busy) return;
    setBusy(true);
    setError(null);
    try {
      await setWorkflowEdge(projectKey, workflowKey, assignChoice);
      onEdgeAssigned(assignChoice);
      setStep("review");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to assign the Edge.");
      setBusy(false);
      return;
    }
    setBusy(false);
    await prepare();
  };

  const deploy = async () => {
    if (!versionId || camerasWithoutChoice.length > 0 || cameraProblems.length > 0 || missingSecrets.length > 0) {
      setError(
        !versionId
          ? "No version ready — reopen this dialog to try preparing it again."
          : camerasWithoutChoice.length > 0
            ? "Choose a camera for every Camera node in Node Setup."
            : cameraProblems.length > 0
              ? cameraProblems[0]
              : `Enter a value for every secret binding: ${missingSecrets.join(", ")}.`
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createDeployment(projectKey, {
        workflow_version_id: versionId,
        secret_bindings: Object.fromEntries(secretKeys.map((key) => [key, secretValues[key]])),
      });
      setSecretValues({});
      setStep("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Deploy failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" onClick={() => void open()} className="btn btn-primary btn-sm">
        <Rocket size={14} /> Review &amp; Deploy
      </button>

      {/* onClose covers Cancel, Esc, and the backdrop: secret values never outlive the dialog. */}
      <dialog ref={dialogRef} className="modal" onClose={() => setSecretValues({})}>
        <div className="modal-box max-w-lg">
          {step === "done" ? (
            <div className="flex flex-col items-center gap-3 py-6 text-center">
              <CheckCircle2 size={36} className="text-success" />
              <p className="text-sm font-semibold">Deployment queued</p>
              <p className="text-xs text-base-content/55">
                Track install progress on the Live Monitor / Edge sections.
              </p>
              <button
                type="button"
                onClick={() => dialogRef.current?.close()}
                className="btn btn-primary btn-sm"
              >
                Close
              </button>
            </div>
          ) : step === "assign" ? (
            <>
              <h3 className="text-base font-semibold">Choose this workflow&apos;s Edge</h3>
              <p className="mt-0.5 text-xs text-base-content/60">
                One Edge runs one workflow, and this workflow has no Edge. Pick a free one. You can change
                it later from the Workflows list while nothing is deployed.
              </p>
              <div className="mt-4 flex flex-col gap-3">
                {error && (
                  <div role="alert" className="alert alert-error py-2 text-sm">
                    <span>{error}</span>
                  </div>
                )}
                {preparing ? (
                  <span className="loading loading-spinner loading-md self-center text-primary" />
                ) : freeChoices.length === 0 ? (
                  <p role="alert" className="rounded-box border border-warning/40 bg-warning/10 p-3 text-xs">
                    Every Edge of this project already has a workflow. Delete a workflow to free its Edge.
                  </p>
                ) : (
                  <select
                    className="select select-sm w-full"
                    value={assignChoice}
                    onChange={(e) => setAssignChoice(e.target.value)}
                  >
                    <option value="">Select a free Edge…</option>
                    {freeChoices.map((choice) => (
                      <option key={choice.id} value={choice.id}>
                        {edgeLabel(choice)} · {choice.status || "offline"}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div className="modal-action mt-5">
                <button
                  type="button"
                  onClick={() => dialogRef.current?.close()}
                  disabled={busy}
                  className="btn btn-ghost btn-sm"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void assign()}
                  disabled={preparing || busy || !assignChoice}
                  className="btn btn-primary btn-sm"
                >
                  {busy && <span className="loading loading-spinner loading-xs" />}
                  Use this Edge
                </button>
              </div>
            </>
          ) : (
            <>
              <h3 className="text-base font-semibold">Review &amp; Deploy</h3>
              <p className="mt-0.5 text-xs text-base-content/60">
                This workflow runs on {edgeLabel(edge, "its Edge")}. The deployment goes there.
              </p>

              {preparing ? (
                <div className="flex flex-col items-center gap-2 py-8 text-center">
                  <span className="loading loading-spinner loading-md text-primary" />
                  <p className="text-sm text-base-content/60">Preparing deployment…</p>
                </div>
              ) : (
                <div className="mt-4 flex flex-col gap-4">
                  {error && (
                    <div role="alert" className="alert alert-error py-2 text-sm">
                      <span>{error}</span>
                    </div>
                  )}

                  {camerasWithoutChoice.length > 0 && (
                    <div role="alert" className="alert alert-warning py-2 text-sm">
                      <TriangleAlert size={16} className="shrink-0" />
                      <span>
                        Choose a camera in Node Setup for{" "}
                        {camerasWithoutChoice.map((n, i) => (
                          <span key={n.id}>
                            {i > 0 && ", "}
                            <code className="font-mono">{String(n.data.nodeKey ?? n.id)}</code>
                          </span>
                        ))}{" "}
                        before deploying.
                      </span>
                    </div>
                  )}

                  {cameraProblems.length > 0 && (
                    <div role="alert" className="alert alert-warning py-2 text-sm">
                      <TriangleAlert size={16} className="shrink-0" />
                      <span>{cameraProblems.join(" ")}</span>
                    </div>
                  )}

                  {unknownClassNames.length > 0 && (
                    <div role="alert" className="alert alert-warning py-2 text-sm">
                      <TriangleAlert size={16} className="shrink-0" />
                      <span>
                        main.py checks for{" "}
                        {unknownClassNames.map((name, i) => (
                          <span key={name}>
                            {i > 0 && ", "}
                            <code className="font-mono">{name}</code>
                          </span>
                        ))}{" "}
                        — {unknownClassNames.length === 1 ? "that class isn't" : "those classes aren't"}{" "}
                        in any configured Model&apos;s class list. Check for a typo or a model that
                        changed.
                      </span>
                    </div>
                  )}

                  <div className="rounded-box border border-base-300 p-3">
                    <p className="mb-2 text-xs font-semibold">1 · Version</p>
                    <select className="select select-sm w-full" value={versionId} disabled>
                      <option value="">Preparing automatically…</option>
                      {versions.map((v) => (
                        <option key={v.id} value={v.id}>
                          v{v.version_num} (prepared automatically)
                        </option>
                      ))}
                    </select>
                  </div>

                  {secretKeys.length > 0 && (
                    <div className="rounded-box border border-base-300 p-3">
                      <p className="mb-1 text-xs font-semibold">2 · Secret bindings</p>
                      <p className="mb-2 text-[0.7rem] text-base-content/50">
                        Stored encrypted and delivered only to this workflow&apos;s Edge. Never shown
                        again — enter them on every deploy.
                      </p>
                      <div className="flex flex-col gap-2">
                        {secretKeys.map((key) => (
                          <label key={key} className="flex items-center gap-2">
                            <span className="w-28 shrink-0 truncate font-mono text-xs" title={key}>
                              {key}
                            </span>
                            <input
                              type="password"
                              autoComplete="new-password"
                              spellCheck={false}
                              className="input input-sm flex-1"
                              value={secretValues[key] ?? ""}
                              onChange={(e) =>
                                setSecretValues((current) => ({ ...current, [key]: e.target.value }))
                              }
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="modal-action mt-5">
                <button
                  type="button"
                  onClick={() => dialogRef.current?.close()}
                  disabled={busy}
                  className="btn btn-ghost btn-sm"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void deploy()}
                  disabled={
                    preparing ||
                    busy ||
                    !versionId ||
                    camerasWithoutChoice.length > 0 ||
                    cameraProblems.length > 0 ||
                    missingSecrets.length > 0
                  }
                  className="btn btn-primary btn-sm"
                >
                  {busy && <span className="loading loading-spinner loading-xs" />}
                  Deploy
                </button>
              </div>
            </>
          )}
        </div>
        <form method="dialog" className="modal-backdrop">
          <button aria-label="Close">close</button>
        </form>
      </dialog>
    </>
  );
}
