"use client";

import { useRef, useState } from "react";
import { ImagePlus, Trash2, Upload, X } from "lucide-react";
import { VideoFrameCapture } from "./VideoFrameCapture";
import { EdgeCameraCapture } from "./EdgeCameraCapture";

type Tab = "image" | "video" | "camera";

interface Captured {
  id: string;
  file: File;
  url: string;
}

interface AddMediaDialogProps {
  projectKey: string;
  uploading: boolean;
  /** hand off the staged files; the parent uploads them via useDatasetImages */
  onAddFiles: (files: File[]) => void | Promise<void>;
}

/**
 * Replaces the plain "Upload images" button. One dialog, three ways to get
 * frames into a dataset — pick image files, grab frames from a local video,
 * or capture from a live Edge-camera preview. Every source stages JPEG/image
 * `File`s into one tray; "Add to dataset" uploads them together through the
 * parent's normal upload path (`POST /v1/datasets/{id}/images/upload`).
 */
export function AddMediaDialog({ projectKey, uploading, onAddFiles }: AddMediaDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [mounted, setMounted] = useState(false); // gate tab bodies (Edge WebRTC session) to "dialog open"
  const [tab, setTab] = useState<Tab>("image");
  const [captured, setCaptured] = useState<Captured[]>([]);

  const open = () => {
    setTab("image");
    setMounted(true);
    dialogRef.current?.showModal();
  };

  const clearCaptured = () => {
    setCaptured((prev) => {
      prev.forEach((c) => URL.revokeObjectURL(c.url));
      return [];
    });
  };

  const handleClose = () => {
    clearCaptured();
    setMounted(false);
  };

  const addCaptured = (file: File) => {
    setCaptured((prev) => [
      ...prev,
      { id: `${Date.now()}-${prev.length}`, file, url: URL.createObjectURL(file) },
    ]);
  };

  const removeCaptured = (id: string) => {
    setCaptured((prev) => {
      const hit = prev.find((c) => c.id === id);
      if (hit) URL.revokeObjectURL(hit.url);
      return prev.filter((c) => c.id !== id);
    });
  };

  const submit = async () => {
    if (captured.length === 0 || uploading) return;
    await onAddFiles(captured.map((c) => c.file));
    clearCaptured();
    dialogRef.current?.close();
  };

  const tabs: { id: Tab; label: string }[] = [
    { id: "image", label: "Image files" },
    { id: "video", label: "Video frames" },
    { id: "camera", label: "Edge camera" },
  ];

  return (
    <>
      <button type="button" onClick={open} className="btn btn-primary btn-sm">
        <ImagePlus size={14} /> Add media
      </button>

      <dialog ref={dialogRef} className="modal" onClose={handleClose}>
        <div className="modal-box max-w-2xl">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-base font-semibold">Add media to dataset</h3>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close"
              className="btn btn-ghost btn-square btn-xs"
            >
              <X size={16} />
            </button>
          </div>

          <div role="tablist" className="tabs tabs-box mb-4">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                onClick={() => setTab(t.id)}
                className={`tab ${tab === t.id ? "tab-active" : ""}`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {mounted && tab === "image" && (
            <label className="flex h-40 cursor-pointer flex-col items-center justify-center gap-2 rounded-box border border-dashed border-base-300 text-sm text-base-content/50 hover:border-primary/40">
              <Upload size={20} className="text-base-content/40" />
              Click to choose image files
              <input
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  Array.from(e.target.files ?? []).forEach(addCaptured);
                  e.target.value = "";
                }}
              />
            </label>
          )}
          {mounted && tab === "video" && <VideoFrameCapture onCapture={addCaptured} />}
          {mounted && tab === "camera" && (
            <EdgeCameraCapture projectKey={projectKey} onCapture={addCaptured} />
          )}

          {captured.length > 0 && (
            <div className="mt-5">
              <p className="mb-2 font-mono text-[0.65rem] tracking-wide text-base-content/45 uppercase">
                Staged · {captured.length}
              </p>
              <div className="flex flex-wrap gap-2">
                {captured.map((c) => (
                  <div
                    key={c.id}
                    className="group relative h-16 w-16 overflow-hidden rounded-field border border-base-300"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
                    <img src={c.url} alt="" className="h-full w-full object-cover" />
                    <button
                      type="button"
                      onClick={() => removeCaptured(c.id)}
                      aria-label="Remove"
                      className="absolute inset-0 flex items-center justify-center bg-base-100/70 opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 size={14} className="text-error" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="modal-action mt-5">
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              className="btn btn-ghost btn-sm"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={captured.length === 0 || uploading}
              className="btn btn-primary btn-sm"
            >
              {uploading && <span className="loading loading-spinner loading-xs" />}
              Add {captured.length > 0 ? captured.length : ""} to dataset
            </button>
          </div>
        </div>
        <form method="dialog" className="modal-backdrop">
          <button aria-label="Close">close</button>
        </form>
      </dialog>
    </>
  );
}
