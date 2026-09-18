"use client";

import { useCallback, useRef, useState } from "react";
import { Play } from "lucide-react";
import { useDatasets } from "@/hooks/useDatasets";
import { useJobProgress } from "@/hooks/useJobProgress";
import { createTrainingJob, type ModelSize } from "@/lib/jobsApi";

const MODEL_SIZES: { value: ModelSize; label: string }[] = [
 { value: "n", label: "n · nano (fastest)"},
 { value: "s", label: "s · small"},
 { value: "m", label: "m · medium"},
 { value: "l", label: "l · large"},
 { value: "x", label: "x · xlarge (slowest)"},
];

interface StartTrainingDialogProps {
 projectKey: string;
 /** called once a training run completes — refetch model versions */
 onComplete: () => void;
}

/** Queue a `train_detect` job over a dataset, then poll it to completion. */
export function StartTrainingDialog({ projectKey, onComplete }: StartTrainingDialogProps) {
 const dialogRef = useRef<HTMLDialogElement>(null);
 const { datasets } = useDatasets(projectKey);
 const [datasetId, setDatasetId] = useState("");
 const [epochs, setEpochs] = useState(100);
 const [modelSize, setModelSize] = useState<ModelSize>("n");

 const handleComplete = useCallback(() => {
 onComplete();
 dialogRef.current?.close();
 }, [onComplete]);

 const { running, progress, message, error, run, reset } = useJobProgress(handleComplete);

 const open = () => {
 reset();
 setDatasetId(datasets[0]?.id ?? "");
 setEpochs(100);
 setModelSize("n");
 dialogRef.current?.showModal();
 };

 return (
 <>
 <button type="button"onClick={open} className="btn btn-primary btn-sm">
 <Play size={14} /> Start training
 </button>

 <dialog ref={dialogRef} className="modal"onClose={reset}>
 <div className="modal-box max-w-md">
 <h3 className="text-base font-semibold">Start a training run</h3>
 <p className="mt-1 text-sm text-base-content/60">
 Queues a detection training job over the whole dataset. A completed run adds a new model
 version.
 </p>

 <div className="mt-5 flex flex-col gap-4">
 {error && (
 <div role="alert"className="alert alert-error py-2 text-sm">
 <span>{error}</span>
 </div>
 )}

 <label className="flex flex-col items-start gap-1.5">
 <span className="text-sm text-base-content/80">Dataset</span>
 <select
 className="select w-full"
 value={datasetId}
 onChange={(e) => setDatasetId(e.target.value)}
 disabled={running || datasets.length === 0}
 >
 {datasets.length === 0 && <option value="">No datasets yet</option>}
 {datasets.map((d) => (
 <option key={d.id} value={d.id}>
 {d.name} ({d.image_count} images)
 </option>
 ))}
 </select>
 </label>

 <label className="flex flex-col items-start gap-1.5">
 <span className="text-sm text-base-content/80">Epochs</span>
 <input
 type="number"
 min={1}
 max={1000}
 value={epochs}
 onChange={(e) => setEpochs(Math.max(1, Math.min(1000, Number(e.target.value) || 1)))}
 disabled={running}
 className="input w-full"
 />
 </label>

 <label className="flex flex-col items-start gap-1.5">
 <span className="text-sm text-base-content/80">Model size</span>
 <select
 className="select w-full"
 value={modelSize}
 onChange={(e) => setModelSize(e.target.value as ModelSize)}
 disabled={running}
 >
 {MODEL_SIZES.map((s) => (
 <option key={s.value} value={s.value}>
 {s.label}
 </option>
 ))}
 </select>
 </label>

 {running && (
 <div>
 <progress className="progress progress-primary w-full"value={progress} max={100} />
 <p className="mt-1 text-xs text-base-content/50">
 {message || "Training…"} {progress}%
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
 {running ? "Runs in the background" : "Cancel"}
 </button>
 <button
 type="button"
 onClick={() =>
 void run(() => createTrainingJob(projectKey, { datasetId, epochs, modelSize }))
 }
 disabled={!datasetId || running}
 className="btn btn-primary btn-sm"
 >
 {running && <span className="loading loading-spinner loading-xs"/>}
 {running ? `Training ${progress}%` : "Start"}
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
