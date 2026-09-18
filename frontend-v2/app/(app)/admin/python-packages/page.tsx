"use client";

import { useState } from "react";
import { Package, Plus, RefreshCw, Settings } from "lucide-react";
import { AdminGuard } from "@/components/auth/AdminGuard";
import { PackageCard } from "@/components/admin/packages/PackageCard";
import { PackageDialog } from "@/components/admin/packages/PackageDialog";
import { PackageFilesDialog } from "@/components/admin/packages/PackageFilesDialog";
import { PackageSettingsDialog } from "@/components/admin/packages/PackageSettingsDialog";
import { usePythonPackages } from "@/hooks/usePythonPackages";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import type { PythonPackage } from "@/lib/pythonPackagesApi";

export default function PythonPackageRegistryPage() {
  const {
    packages,
    settings,
    counts,
    loading,
    saving,
    error,
    search,
    setSearch,
    showDisabled,
    setShowDisabled,
    refresh,
    savePackage,
    toggleAllowed,
    removePackage,
    saveSettings,
  } = usePythonPackages();

  const [editing, setEditing] = useState<{ item: PythonPackage | null } | null>(null);
  const [filesItem, setFilesItem] = useState<PythonPackage | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  const handleRemove = async (item: PythonPackage) => {
    if (
      !(await confirm(
        `Remove "${item.name}" from the package registry? Existing published workflow versions will not be changed.`
      ))
    ) {
      return;
    }
    await removePackage(item.name);
  };

  return (
    <AdminGuard>
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 overflow-y-auto p-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-semibold">
              <Package size={18} className="text-primary" />
              Python Package Registry
            </h1>
            <p className="text-sm text-base-content/60">
              Control packages and versions available to workflow authors.
            </p>
          </div>
          <div className="flex gap-2">
            <button type="button" onClick={() => setSettingsOpen(true)} className="btn btn-outline btn-sm">
              <Settings size={14} /> Settings
            </button>
            <button type="button" onClick={() => setEditing({ item: null })} className="btn btn-primary btn-sm">
              <Plus size={14} /> Add package
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-2 rounded-box border border-base-300 bg-base-100 p-3 sm:flex-row sm:items-center">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search packages"
            className="input input-sm flex-1"
          />
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={showDisabled}
              onChange={(e) => setShowDisabled(e.target.checked)}
              className="toggle toggle-primary toggle-sm"
            />
            Show disabled
          </label>
          <button type="button" onClick={() => void refresh()} aria-label="Refresh" className="btn btn-ghost btn-square btn-sm">
            <RefreshCw size={14} />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          <span className="badge badge-outline">{counts.total} packages</span>
          <span className="badge badge-success badge-outline">{counts.allowed} allowed</span>
          <span className="badge badge-ghost">{counts.disabled} disabled</span>
          <span className="badge badge-outline font-mono">
            Maximum {settings.max_packages_per_workflow} per workflow
          </span>
          {settings.allow_unlisted && <span className="badge badge-warning">Unlisted packages allowed</span>}
        </div>

        {error && (
          <div role="alert" className="alert alert-error">
            <span className="text-sm">{error}</span>
          </div>
        )}

        {loading ? (
          <div className="flex flex-1 items-center justify-center py-16">
            <span className="loading loading-spinner loading-lg text-primary" />
          </div>
        ) : packages.length === 0 ? (
          <div className="rounded-box border border-dashed border-base-300 py-16 text-center text-base-content/40">
            <Package size={36} className="mx-auto" />
            <p className="mt-2 text-sm">No packages found.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {packages.map((item) => (
              <PackageCard
                key={item.name}
                item={item}
                busy={saving}
                onToggleAllowed={toggleAllowed}
                onManageFiles={setFilesItem}
                onEdit={(pkg) => setEditing({ item: pkg })}
                onRemove={(pkg) => void handleRemove(pkg)}
              />
            ))}
          </div>
        )}

        <PackageDialog
          open={editing !== null}
          item={editing?.item ?? null}
          busy={saving}
          onClose={() => setEditing(null)}
          onSave={savePackage}
        />
        <PackageFilesDialog item={filesItem} onClose={() => setFilesItem(null)} />
        <PackageSettingsDialog
          open={settingsOpen}
          settings={settings}
          busy={saving}
          onClose={() => setSettingsOpen(false)}
          onSave={saveSettings}
        />
        {confirmDialog}
      </main>
    </AdminGuard>
  );
}
