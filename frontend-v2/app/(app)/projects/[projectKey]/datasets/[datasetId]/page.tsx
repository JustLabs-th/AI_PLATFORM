"use client";

import { useCallback, useState } from "react";
import { useParams } from "next/navigation";
import { ArrowLeft, Trash2 } from "lucide-react";
import Link from "next/link";
import { useDatasets } from "@/hooks/useDatasets";
import { useDatasetImages } from "@/hooks/useDatasetImages";
import { useLabels } from "@/hooks/useLabels";
import { useImageBlobUrl } from "@/hooks/useImageBlobUrl";
import { useImageAnnotations } from "@/hooks/useImageAnnotations";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import { useDatasetLabelStats } from "@/hooks/useDatasetLabelStats";
import { ImageFilmstrip } from "@/components/projects/datasets/ImageFilmstrip";
import { AddMediaDialog } from "@/components/projects/datasets/AddMediaDialog";
import { AutoLabelDialog } from "@/components/projects/datasets/AutoLabelDialog";
import { AnnotationCanvas } from "@/components/projects/datasets/AnnotationCanvas";
import { AnnotationSidePanel } from "@/components/projects/datasets/AnnotationSidePanel";
import { TrainModelCard } from "@/components/projects/datasets/TrainModelCard";
import { LabelCountsCard } from "@/components/projects/datasets/LabelCountsCard";

/**
 * Image browser + annotation workspace for one dataset. Draw boxes with
 * the currently "armed" label, select/delete existing ones — see
 * AnnotationCanvas's comment for what this slice deliberately doesn't do
 * yet (resize/move an existing box).
 */
export default function DatasetImagesPage() {
  const { projectKey, datasetId } = useParams<{ projectKey: string; datasetId: string }>();
  const { datasets } = useDatasets(projectKey);
  const dataset = datasets.find((d) => d.id === datasetId);

  const {
    images,
    total: totalImages,
    loading: imagesLoading,
    uploading,
    error: imagesError,
    upload,
    remove: removeImage,
    loadMore,
    refresh: refreshImages,
  } = useDatasetImages(datasetId);
  const [loadingMore, setLoadingMore] = useState(false);

  const handleLoadMore = async () => {
    setLoadingMore(true);
    try {
      await loadMore();
    } finally {
      setLoadingMore(false);
    }
  };
  const { labels } = useLabels(projectKey);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  const [selectedImageId, setSelectedImageId] = useState<string | null>(null);
  const [armedLabelId, setArmedLabelId] = useState<string | null>(null);
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);

  const { url: imageUrl } = useImageBlobUrl(selectedImageId);
  const {
    annotations,
    saving: savingAnnotations,
    error: annotationsError,
    addBox,
    removeBox,
    updateBox,
    reload: reloadAnnotations,
  } = useImageAnnotations(selectedImageId);

  // Annotations are saved on every edit and `images` is re-fetched after an
  // upload, delete or auto-label run — either changing means counts may have.
  const { stats: labelStats, error: labelStatsError } = useDatasetLabelStats(datasetId, annotations, images);

  const handleAutoLabelDone = useCallback(() => {
    void refreshImages();
    reloadAnnotations();
  }, [refreshImages, reloadAnnotations]);

  const handleSelectImage = (imageId: string) => {
    setSelectedImageId(imageId);
    setSelectedAnnotationId(null);
  };

  const handleDeleteImage = async () => {
    if (!selectedImageId) return;
    const ok = await confirm(
      "Delete this image? This permanently deletes the file and every annotation on it."
    );
    if (!ok) return;
    await removeImage(selectedImageId);
    setSelectedImageId(null);
  };

  return (
    <main className="flex flex-1 flex-col p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link
            href={`/projects/${projectKey}/datasets`}
            className="flex items-center gap-1.5 text-xs text-base-content/50 hover:text-base-content"
          >
            <ArrowLeft size={13} /> Back to Datasets
          </Link>
          <h1 className="mt-1 text-lg font-semibold">{dataset?.name ?? "Dataset"}</h1>
        </div>
        <div className="flex gap-2">
          <AutoLabelDialog
            projectKey={projectKey}
            datasetId={datasetId}
            imageCount={totalImages}
            onComplete={handleAutoLabelDone}
          />
          <AddMediaDialog
            projectKey={projectKey}
            uploading={uploading}
            onAddFiles={(files) => upload(files)}
          />
        </div>
      </div>

      {imagesError && (
        <div role="alert" className="alert alert-error mb-4 text-sm">
          <span>{imagesError}</span>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 justify-center">
          <div className="w-full max-w-6xl">
            {!selectedImageId ? (
              <div className="flex h-full min-h-72 items-center justify-center rounded-box border border-dashed border-base-300 text-sm text-base-content/40">
                Select an image below to annotate
              </div>
            ) : !imageUrl ? (
              <div className="flex h-full min-h-72 items-center justify-center rounded-box border border-base-300">
                <span className="loading loading-spinner loading-lg text-primary" />
              </div>
            ) : (
              <>
                {annotationsError && (
                  <div role="alert" className="alert alert-error mb-3 text-sm">
                    <span>{annotationsError}</span>
                  </div>
                )}
                <AnnotationCanvas
                  imageUrl={imageUrl}
                  annotations={annotations}
                  labels={labels}
                  armedLabelId={armedLabelId}
                  selectedAnnotationId={selectedAnnotationId}
                  onSelect={setSelectedAnnotationId}
                  onDraw={(bbox, labelId) => void addBox(bbox, labelId)}
                  onUpdateBox={(id, bbox) => void updateBox(id, bbox)}
                  saving={savingAnnotations}
                />
                <button
                  type="button"
                  onClick={() => void handleDeleteImage()}
                  className="btn btn-ghost btn-sm mt-2 text-error"
                >
                  <Trash2 size={14} /> Delete image
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex w-full shrink-0 flex-col gap-4 lg:w-72">
          <AnnotationSidePanel
            labels={labels}
            armedLabelId={armedLabelId}
            onArmLabel={setArmedLabelId}
            annotations={annotations}
            selectedAnnotationId={selectedAnnotationId}
            onSelectAnnotation={setSelectedAnnotationId}
            onDeleteAnnotation={(id) => void removeBox(id)}
          />
          <LabelCountsCard
            labels={labels}
            imageAnnotations={selectedImageId ? annotations : null}
            stats={labelStats}
            error={labelStatsError}
          />
          <TrainModelCard
            projectKey={projectKey}
            datasetId={datasetId}
            images={images}
            total={totalImages}
            selectedImageId={selectedImageId}
          />
        </div>
      </div>

      <div className="mt-4 rounded-box border border-base-300 bg-base-100">
        {imagesLoading ? (
          <div className="flex justify-center py-10">
            <span className="loading loading-spinner text-primary" />
          </div>
        ) : (
          <ImageFilmstrip
            images={images}
            selectedId={selectedImageId}
            onSelect={handleSelectImage}
            canLoadMore={images.length < totalImages}
            loadingMore={loadingMore}
            onLoadMore={() => void handleLoadMore()}
            loadedLabel={`${images.length}/${totalImages}`}
          />
        )}
      </div>

      {confirmDialog}
    </main>
  );
}
