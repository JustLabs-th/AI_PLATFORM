"use client";

import { useRef, useState } from "react";
import { CheckCircle2, Rocket, TriangleAlert } from "lucide-react";
import {
  createDeployment,
  getWorkflow,
  listWorkflowVersions,
  publishWorkflowVersion,
  validateWorkflowDefinition,
  type WorkflowVersion,
} from "@/lib/workflowApi";
import { listModelVersions } from "@/lib/modelsApi";
import { findUnknownClassNames } from "@/lib/workflowEditor/classCheck";
import { secretReferences } from "@/lib/workflowEditor/secretBindings";
import type { EdgeWithCameras } from "@/lib/projectEdgesApi";
import type { FlowData, FlowNode } from "@/lib/workflowEditor/types";

interface DeployDialogProps {
  projectKey: string;
  workflowKey: string;
  nodes: FlowNode<FlowData>[];
  edges: EdgeWithCameras[];
  codeSource: string;
  dirty: boolean;
  serialize: () => unknown;
  /** Saves the draft; resolves false when saving failed. */
  onSaveDraft: () => Promise<boolean>;
  onPublished: (updatedAt: string) => void;
}

type Step = "review" | "done";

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
 * version happened to be selected. Confirmed against
 * `frontend/app/index/ai-initiative/WorkflowTab.tsx`'s `openDeploy` before
 * building this — the earlier version of this dialog required a manual
 * "Publish current" click and defaulted to the latest *existing* (possibly
 * stale) version, which isn't what production does.
 */
export function DeployDialog({
  projectKey,
  workflowKey,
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
  const [edgeId, setEdgeId] = useState("");
  const [bindings, setBindings] = useState<Record<string, string>>({});
  // Deploy-time secret values: kept only while the dialog is open and cleared
  // on open/close/success. Never persisted or logged; the API never returns them.
  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  // Populated once preparation succeeds — a non-blocking heads-up, not a
  // deploy-blocking validation (see classCheck.ts for why this is a
  // heuristic, not a real Python parse).
  const [unknownClassNames, setUnknownClassNames] = useState<string[]>([]);

  // Camera nodes that need an Edge-camera binding at deploy time.
  const cameraNodes = nodes.filter(
    (n) =>
      n.data.toolType === "camera" &&
      (n.data.config as Record<string, unknown>)?.connection_mode !== "direct_rtsp"
  );
  const selectedEdge = edges.find((e) => e.id === edgeId);
  const edgeCameras = (selectedEdge?.cameras ?? []).filter((c) => c.enabled !== false);
  // ${KEY} references in the version being deployed; each needs a value.
  const secretKeys = secretReferences(versions.find((v) => v.id === versionId)?.definition_json);
  const missingSecrets = secretKeys.filter((key) => !secretValues[key]);

  const open = async () => {
    setStep("review");
    setError(null);
    setEdgeId("");
    setBindings({});
    setSecretValues({});
    setVersionId("");
    setVersions([]);
    setUnknownClassNames([]);
    setPreparing(true);
    dialogRef.current?.showModal();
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

  const deploy = async () => {
    const missing = cameraNodes.filter((n) => !bindings[String(n.data.nodeKey)]);
    if (!versionId || !edgeId || missing.length > 0 || missingSecrets.length > 0) {
      setError(
        !versionId
          ? "No version ready — reopen this dialog to try preparing it again."
          : !edgeId
            ? "Select an Edge."
            : missing.length > 0
              ? "Bind a camera for every Camera node."
              : `Enter a value for every secret binding: ${missingSecrets.join(", ")}.`
      );
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const parameter_values = Object.fromEntries(
        cameraNodes.map((n) => [`${n.data.nodeKey}.camera_key`, bindings[String(n.data.nodeKey)]])
      );
      await createDeployment(projectKey, {
        workflow_version_id: versionId,
        edge_id: edgeId,
        parameter_values,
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
          ) : (
            <>
              <h3 className="text-base font-semibold">Review &amp; Deploy</h3>
              <p className="mt-0.5 text-xs text-base-content/60">
                One deployment runs on exactly one Edge. The same Workflow can be deployed to
                multiple Edges.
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
                    <select
                      className="select select-sm w-full"
                      value={versionId}
                      disabled
                    >
                      <option value="">Preparing automatically…</option>
                      {versions.map((v) => (
                        <option key={v.id} value={v.id}>
                          v{v.version_num} (prepared automatically)
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="rounded-box border border-base-300 p-3">
                    <p className="mb-2 text-xs font-semibold">2 · Edge</p>
                    <select
                      className="select select-sm w-full"
                      value={edgeId}
                      onChange={(e) => {
                        const nextEdgeId = e.target.value;
                        setEdgeId(nextEdgeId);
                        // Only one reasonable choice exists — skip making the
                        // user pick it. Any other shape (more than one Camera
                        // node, or more than one candidate camera) stays
                        // manual: which node maps to which physical camera
                        // isn't guessable from count alone.
                        const nextEdge = edges.find((edge) => edge.id === nextEdgeId);
                        const nextEdgeCameras = (nextEdge?.cameras ?? []).filter((c) => c.enabled !== false);
                        if (cameraNodes.length === 1 && nextEdgeCameras.length === 1) {
                          setBindings({ [String(cameraNodes[0].data.nodeKey)]: nextEdgeCameras[0].camera_key });
                        } else {
                          setBindings({});
                        }
                      }}
                    >
                      <option value="">Select an Edge…</option>
                      {edges.map((edge) => (
                        <option key={edge.id} value={edge.id}>
                          {edge.name || edge.edge_key} · {edge.status || "offline"}
                        </option>
                      ))}
                    </select>
                  </div>

                  {cameraNodes.length > 0 && (
                    <div className="rounded-box border border-base-300 p-3">
                      <p className="mb-2 text-xs font-semibold">3 · Camera bindings</p>
                      {cameraNodes.length === 1 && edgeCameras.length === 1 && (
                        <p className="-mt-1 mb-2 text-[0.7rem] text-base-content/50">
                          Only one camera on this Edge — selected automatically.
                        </p>
                      )}
                      <div className="flex flex-col gap-2">
                        {cameraNodes.map((n) => (
                          <label key={n.id} className="flex items-center gap-2">
                            <span className="w-28 shrink-0 truncate font-mono text-xs">
                              {String(n.data.nodeKey)}
                            </span>
                            <select
                              className="select select-sm flex-1"
                              value={bindings[String(n.data.nodeKey)] ?? ""}
                              onChange={(e) =>
                                setBindings((b) => ({
                                  ...b,
                                  [String(n.data.nodeKey)]: e.target.value,
                                }))
                              }
                              disabled={!edgeId}
                            >
                              <option value="">
                                {!edgeId ? "Pick an Edge first" : "Select a camera…"}
                              </option>
                              {edgeCameras.map((c) => (
                                <option key={c.id} value={c.camera_key}>
                                  {c.camera_key}
                                </option>
                              ))}
                            </select>
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  {secretKeys.length > 0 && (
                    <div className="rounded-box border border-base-300 p-3">
                      <p className="mb-1 text-xs font-semibold">
                        {cameraNodes.length > 0 ? "4" : "3"} · Secret bindings
                      </p>
                      <p className="mb-2 text-[0.7rem] text-base-content/50">
                        Stored encrypted and delivered only to the selected Edge. Never shown again —
                        enter them on every deploy.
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
                  disabled={preparing || busy || !versionId || !edgeId || missingSecrets.length > 0}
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
