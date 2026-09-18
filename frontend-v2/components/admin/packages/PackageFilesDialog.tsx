"use client";

import { useEffect, useState } from "react";
import { CloudDownload, Trash2 } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { usePackageFiles } from "@/hooks/usePackageFiles";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import type { PythonPackage } from "@/lib/pythonPackagesApi";

interface PackageFilesDialogProps {
  item: PythonPackage | null;
  onClose: () => void;
}

/**
 * Manages the wheel files uploaded for one package — served to Edges with no
 * public internet as an internal PEP 503 package index (`GET
 * /v1/pip/simple/`). A package with zero files here cannot be installed
 * offline regardless of its `allowed` flag.
 */
export function PackageFilesDialog({ item, onClose }: PackageFilesDialogProps) {
  const { files, loading, busy, error, upload, fetchFromPyPI, remove } = usePackageFiles(item?.name ?? null);
  const [version, setVersion] = useState("");
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  useEffect(() => {
    if (item) Promise.resolve().then(() => setVersion(""));
  }, [item]);

  const handleRemove = async (filename: string, fileId: string) => {
    if (!(await confirm(`Remove "${filename}"? Edges relying on it for offline installs will no longer find it.`))) {
      return;
    }
    await remove(fileId);
  };

  return (
    <>
      <Dialog
        open={Boolean(item)}
        onClose={onClose}
        title={`Uploaded files — ${item?.display_name || item?.name}`}
        description={
          <>
            Served to Edges with no public internet as an internal PEP 503 package index (
            <code className="font-mono">GET /v1/pip/simple/</code>). Upload the wheel file(s) this
            package needs.
          </>
        }
        actions={
          <button type="button" onClick={onClose} className="btn btn-sm">
            Close
          </button>
        }
      >
        <div className="flex flex-col gap-3">
          <input
            type="file"
            accept=".whl"
            disabled={busy || loading}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void upload(file);
            }}
            className="file-input file-input-sm w-full"
          />

          <div className="flex items-start gap-2">
            <label className="input input-sm flex-1">
              <span className="label">Version</span>
              <input
                type="text"
                placeholder="latest"
                value={version}
                disabled={busy}
                onChange={(e) => setVersion(e.target.value)}
              />
            </label>
            <button
              type="button"
              onClick={() => void fetchFromPyPI(version)}
              disabled={busy || loading}
              className="btn btn-outline btn-sm"
            >
              <CloudDownload size={14} /> Fetch from PyPI
            </button>
          </div>
          <p className="-mt-2 text-xs text-base-content/50">
            Downloads the prebuilt wheel file(s) for this package straight from PyPI — no need to
            download and upload it by hand. Leave version blank for the latest release.
          </p>

          {error && <p className="text-sm text-error">{error}</p>}

          {loading ? (
            <div className="flex justify-center py-6">
              <span className="loading loading-spinner text-primary" />
            </div>
          ) : files.length === 0 ? (
            <p className="text-sm text-base-content/60">
              No files uploaded yet — this package cannot be installed on an Edge with no internet
              access until at least one wheel file is uploaded here.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {files.map((file) => (
                <li
                  key={file.id}
                  className="flex items-center justify-between gap-2 rounded-field border border-base-300 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate font-mono text-xs">{file.filename}</p>
                    <p className="text-xs text-base-content/50">
                      {(file.size_bytes / (1024 * 1024)).toFixed(2)} MB &middot; uploaded by {file.uploaded_by}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${file.filename}`}
                    disabled={busy}
                    onClick={() => void handleRemove(file.filename, file.id)}
                    className="btn btn-ghost btn-square btn-xs text-error shrink-0"
                  >
                    <Trash2 size={13} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Dialog>
      {confirmDialog}
    </>
  );
}
