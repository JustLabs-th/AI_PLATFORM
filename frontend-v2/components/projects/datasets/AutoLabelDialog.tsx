"use client";

import { useCallback, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { listModelVersions, modelVersionLabel, type ModelVersion } from "@/lib/modelsApi";
import { useAutoLabel } from "@/hooks/useAutoLabel";

interface AutoLabelDialogProps {
 projectKey: string;
 datasetId: string;
 imageCount: number;
 /** called once the job completes — refetch images/annotations */
 onComplete: () => void;
}

/**
 * " Auto-label"— run a trained model over every image in the dataset and
 *write its detections back as real annotations (`predict` job with
 * `save_annotations: true`). Ported from `frontend`'s DatasetsTab
 * " Auto-label Dataset"action.
 */
export function AutoLabelDialog({
 projectKey,
 datasetId,
 imageCount,
 onComplete,
}: AutoLabelDialogProps) {
 const dialogRef = useRef<HTMLDialogElement>(null);
 const [models, setModels] = useState<ModelVersion[]>([]);
 const [modelsError, setModelsError] = useState<string | null>(null);
 const [modelId, setModelId] = useState("");
 const [confidence, setConfidence] = useState(0.5);

 const handleComplete = useCallback(() => {
 onComplete();
 dialogRef.current?.close();
 }, [onComplete]);

 const { running, progress, message, error, start, reset } = useAutoLabel(
 projectKey,
 datasetId,
 handleComplete
 );

 const open = async () => {
 reset();
 setModelId("");
 setModelsError(null);
 setModels([]);
 dialogRef.current?.showModal();
 try {
 const rows = await listModelVersions(projectKey);
 setModels(rows);
 setModelId(rows[0]?.id ?? "");
 } catch (err) {
 setModelsError(err instanceof Error ? err.message : "Failed to load model versions.");
 }
 };

 return (
 <>
 <button type="button"onClick={() => void open()} className="btn btn-outline btn-sm">
 <Sparkles size={14} /> Auto-label
 </button>

 <dialog ref={dialogRef} className="modal"onClose={reset}>
 <div className="modal-box max-w-md">
 <h3 className="text-base font-semibold">Auto-label dataset</h3>
 <p className="mt-1 text-sm text-base-content/60">
 Run a model over all {imageCount} image{imageCount === 1 ? "": "s"} — its detections are
 written in as annotations you can then correct by hand.
 </p>

 <div className="mt-5 flex flex-col gap-4">
 {modelsError && (
 <div role="alert"className="alert alert-error py-2 text-sm">
 <span>{modelsError}</span>
 </div>
 )}
 {error && (
 <div role="alert"className="alert alert-error py-2 text-sm">
 <span>{error}</span>
 </div>
 )}

 <label className="flex flex-col items-start gap-1.5">
 <span className="text-sm text-base-content/80">Model version</span>
 <select
 className="select w-full"
 value={modelId}
 onChange={(e) => setModelId(e.target.value)}
 disabled={running || models.length === 0}
 >
 {models.length === 0 && <option value="">No trained models yet</option>}
 {models.map((m) => (
 <option key={m.id} value={m.id}>
 {modelVersionLabel(m)}
 </option>
 ))}
 </select>
 </label>

 <label className="flex flex-col items-start gap-1.5">
 <span className="text-sm text-base-content/80">
 Confidence threshold <span className="font-mono">{confidence.toFixed(2)}</span>
 </span>
 <input
 type="range"
 min={0.1}
 max={0.95}
 step={0.05}
 value={confidence}
 onChange={(e) => setConfidence(Number(e.target.value))}
 disabled={running}
 className="range range-primary range-sm"
 />
 </label>

 {running && (
 <div>
 <progress className="progress progress-primary w-full"value={progress} max={100} />
 <p className="mt-1 text-xs text-base-content/50">
 {message || "Processing dataset…"} {progress}%
 </p>
 </div>
 )}
 </div>

 <div className="modal-action mt-6">
 <button
 type="button"
 onClick={() => dialogRef.current?.close()}
 disabled={running}
 className="btn btn-ghost btn-sm"
 >
 Cancel
 </button>
 <button
 type="button"
 onClick={() => void start(modelId, confidence)}
 disabled={!modelId || running}
 className="btn btn-primary btn-sm"
 >
 {running && <span className="loading loading-spinner loading-xs"/>}
 {running ? `Auto-labeling ${progress}%` : "Start auto-label"}
 </button>
 </div>
 </div>
 <form method="dialog"className="modal-backdrop">
 <button aria-label="Close"disabled={running}>
 close
 </button>
 </form>
 </dialog>
 </>
 );
}
