"use client";

import { useCallback, useEffect, useState } from "react";
import { createDataset, listDatasets, type Dataset } from "@/lib/datasetsApi";
import { importEventsToDataset } from "@/lib/eventsApi";
import {
  groupSkipped,
  imageIdsToPreAnnotate,
  summarizeImport,
  type EventImportResult,
} from "@/lib/eventImport";
import { createAutoLabelJob } from "@/lib/jobsApi";
import { listModelVersions, modelVersionLabel, type ModelVersion } from "@/lib/modelsApi";
import { useJobProgress } from "@/hooks/useJobProgress";
import { Dialog } from "@/components/ui/Dialog";

const NEW_DATASET = "__new__";

interface AddToDatasetDialogProps {
  projectKey: string;
  open: boolean;
  eventIds: string[];
  onClose: () => void;
  /** Called after at least one image was added, so the page can clear its selection. */
  onImported: () => void;
}

/**
 * Copy the snapshots of the selected Events into a dataset (so they can be labeled and used to fine-tune
 * a model) and optionally pre-annotate just the new images with a trained model.
 */
export function AddToDatasetDialog({ projectKey, open, eventIds: selectedIds, onClose, onImported }: AddToDatasetDialogProps) {
  // Frozen at mount: the page clears its selection after an import, which must not change this dialog.
  const [eventIds] = useState(selectedIds);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [models, setModels] = useState<ModelVersion[]>([]);
  const [datasetId, setDatasetId] = useState("");
  const [newName, setNewName] = useState("");
  const [autoLabel, setAutoLabel] = useState(false);
  const [modelId, setModelId] = useState("");
  const [confidence, setConfidence] = useState(0.5);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [result, setResult] = useState<EventImportResult | null>(null);
  const [targetName, setTargetName] = useState("");

  const labelJob = useJobProgress(() => undefined);

  // The page mounts this dialog only while it is open, so every state above starts fresh each time.
  useEffect(() => {
    let cancelled = false;
    Promise.all([listDatasets(projectKey), listModelVersions(projectKey)])
      .then(([rows, versions]) => {
        if (cancelled) return;
        setDatasets(rows);
        setModels(versions);
        setDatasetId((current) => (current && rows.some((d) => d.id === current) ? current : rows[0]?.id || NEW_DATASET));
        setModelId((current) => current || versions[0]?.id || "");
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Failed to load datasets.");
      });
    return () => {
      cancelled = true;
    };
  }, [projectKey]);

  const creatingNew = datasetId === NEW_DATASET;
  const busy = importing || labelJob.running;
  const canSubmit =
    !busy &&
    result === null &&
    eventIds.length > 0 &&
    (creatingNew ? newName.trim().length > 0 : datasetId !== "") &&
    (!autoLabel || modelId !== "");

  const runLabelJob = labelJob.run;
  const submit = useCallback(async () => {
    setImporting(true);
    setImportError(null);
    try {
      let target = datasetId;
      let name = datasets.find((d) => d.id === datasetId)?.name ?? "";
      if (creatingNew) {
        const created = await createDataset(projectKey, {
          name: newName,
          description: "Snapshots added from Event History",
        });
        target = created.id;
        name = created.name;
        setDatasets((rows) => [created, ...rows]);
        setDatasetId(created.id);
      }
      const imported = await importEventsToDataset(projectKey, target, eventIds);
      setResult(imported);
      setTargetName(name);
      if (imported.imported.length > 0) onImported();
      const imageIds = imageIdsToPreAnnotate(imported);
      if (autoLabel && imageIds.length > 0) {
        void runLabelJob(() =>
          createAutoLabelJob(projectKey, { datasetId: target, modelVersionId: modelId, confidence, imageIds })
        );
      }
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "Failed to add events to the dataset.");
    } finally {
      setImporting(false);
    }
  }, [datasetId, datasets, creatingNew, projectKey, newName, eventIds, autoLabel, modelId, confidence, onImported, runLabelJob]);

  const skipped = result ? groupSkipped(result) : [];

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add to dataset"
      description={`${eventIds.length} event${eventIds.length === 1 ? "" : "s"} selected`}
      widthClass="max-w-md"
      actions={
        <>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} disabled={busy}>
            {result ? "Close" : "Cancel"}
          </button>
          {result === null && (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => void submit()} disabled={!canSubmit}>
              {importing ? <span className="loading loading-spinner loading-xs" /> : null}
              Add snapshots
            </button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {loadError && (
          <div role="alert" className="alert alert-error py-2 text-sm">
            <span>{loadError}</span>
          </div>
        )}
        {importError && (
          <div role="alert" className="alert alert-error py-2 text-sm">
            <span>{importError}</span>
          </div>
        )}

        <label className="flex flex-col items-start gap-1.5">
          <span className="text-sm text-base-content/80">Dataset</span>
          <select
            className="select w-full"
            value={datasetId}
            onChange={(e) => setDatasetId(e.target.value)}
            disabled={busy || result !== null}
          >
            {datasets.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name} ({d.image_count})
              </option>
            ))}
            <option value={NEW_DATASET}>New dataset…</option>
          </select>
        </label>

        {creatingNew && result === null && (
          <label className="flex flex-col items-start gap-1.5">
            <span className="text-sm text-base-content/80">New dataset name</span>
            <input
              className="input w-full"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              maxLength={80}
              disabled={busy}
            />
          </label>
        )}

        {result === null && (
          <>
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                className="checkbox checkbox-sm mt-0.5"
                checked={autoLabel}
                onChange={(e) => setAutoLabel(e.target.checked)}
                disabled={busy || models.length === 0}
              />
              <span className="text-sm">
                Pre-annotate the new images with a model
                <span className="block text-xs text-base-content/55">
                  {models.length === 0
                    ? "No trained model in this project yet."
                    : "Only the images added now are predicted; you review and correct the boxes afterwards."}
                </span>
              </span>
            </label>

            {autoLabel && (
              <>
                <label className="flex flex-col items-start gap-1.5">
                  <span className="text-sm text-base-content/80">Model version</span>
                  <select className="select w-full" value={modelId} onChange={(e) => setModelId(e.target.value)} disabled={busy}>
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
                    disabled={busy}
                    className="range range-primary range-sm"
                  />
                </label>
              </>
            )}
          </>
        )}

        {result && (
          <div className="flex flex-col gap-2 text-sm" role="status">
            <p className="font-medium">
              {summarizeImport(result)}
              {targetName ? ` — ${targetName}` : ""}
            </p>
            {skipped.length > 0 && (
              <ul className="list-disc pl-5 text-xs text-base-content/70">
                {skipped.map((row) => (
                  <li key={row.reason}>
                    {row.count} — {row.label}
                  </li>
                ))}
              </ul>
            )}
            {labelJob.running && (
              <div>
                <progress className="progress progress-primary w-full" value={labelJob.progress} max={100} />
                <p className="mt-1 text-xs text-base-content/50">
                  {labelJob.message || "Pre-annotating…"} {labelJob.progress}%
                </p>
              </div>
            )}
            {labelJob.done && (
              <p className="text-xs text-success">Pre-annotation finished. Open the dataset to review the boxes.</p>
            )}
            {labelJob.error && (
              <p role="alert" className="text-xs text-error">
                Pre-annotation failed: {labelJob.error}. The images were added; you can run Auto-label from the
                dataset page.
              </p>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
