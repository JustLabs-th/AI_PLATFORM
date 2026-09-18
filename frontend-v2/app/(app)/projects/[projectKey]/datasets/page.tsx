"use client";

import { useParams } from "next/navigation";
import { useDatasets } from "@/hooks/useDatasets";
import { useLabels } from "@/hooks/useLabels";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import { DatasetList } from "@/components/projects/datasets/DatasetList";
import { CreateDatasetDialog } from "@/components/projects/datasets/CreateDatasetDialog";
import { LabelPalette } from "@/components/projects/datasets/LabelPalette";
import type { Dataset } from "@/lib/datasetsApi";
import type { Label } from "@/lib/labelsApi";

/**
 * Datasets + Labels together (merged 2026-09-09, user request — see
 * lib/projectNavigation.ts). This slice is dataset/label *management*
 * only: create/list/delete a dataset container, and the project's shared
 * label palette. Uploading images into a dataset and the annotation
 * canvas that actually uses these labels are separate, larger pieces of
 * work not built yet.
 */
export default function DatasetsPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const {
    datasets,
    loading: datasetsLoading,
    error: datasetsError,
    create: createDataset,
    remove: removeDataset,
  } = useDatasets(projectKey);
  const {
    labels,
    loading: labelsLoading,
    error: labelsError,
    create: createLabel,
    update: updateLabel,
    remove: removeLabel,
  } = useLabels(projectKey);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  const handleDeleteDataset = async (dataset: Dataset) => {
    const ok = await confirm(
      `Delete "${dataset.name}"? This permanently deletes every image and annotation inside it. This cannot be undone.`
    );
    if (ok) await removeDataset(dataset.id);
  };

  const handleDeleteLabel = async (label: Label) => {
    const ok = await confirm(
      `Delete the "${label.name}" label? Existing annotations using it are not reassigned or cleaned up — they'll simply be skipped on export.`
    );
    if (ok) await removeLabel(label.id);
  };

  return (
    <main className="flex flex-1 flex-col gap-4 p-6 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1">
        <div className="mb-4 flex items-center justify-between">
          <h1 className="text-lg font-semibold">Datasets</h1>
          <CreateDatasetDialog onCreate={createDataset} />
        </div>

        {datasetsError && (
          <div role="alert" className="alert alert-error mb-4 text-sm">
            <span>{datasetsError}</span>
          </div>
        )}

        {datasetsLoading ? (
          <div className="flex justify-center py-10">
            <span className="loading loading-spinner loading-lg text-primary" />
          </div>
        ) : (
          <DatasetList
            datasets={datasets}
            projectKey={projectKey}
            onDelete={(d) => void handleDeleteDataset(d)}
          />
        )}
      </div>

      <div className="w-full lg:w-72">
        {labelsError && (
          <div role="alert" className="alert alert-error mb-4 text-sm">
            <span>{labelsError}</span>
          </div>
        )}
        {labelsLoading ? (
          <div className="flex justify-center py-10">
            <span className="loading loading-spinner text-primary" />
          </div>
        ) : (
          <LabelPalette
            labels={labels}
            onCreate={createLabel}
            onUpdate={updateLabel}
            onDelete={(l) => void handleDeleteLabel(l)}
          />
        )}
      </div>

      {confirmDialog}
    </main>
  );
}
