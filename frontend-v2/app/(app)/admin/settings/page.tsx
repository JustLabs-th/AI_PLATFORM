"use client";

import { Settings } from "lucide-react";
import { AdminGuard } from "@/components/auth/AdminGuard";
import { SettingRow } from "@/components/admin/settings/SettingRow";
import { useAdminSettings } from "@/hooks/useAdminSettings";
import { groupSettings } from "@/lib/adminSettingsApi";

export default function AdminSettingsPage() {
  const { settings, loading, error, busyKey, testing, connection, save, reset, testConnection } = useAdminSettings();
  const groups = groupSettings(settings);

  return (
    <AdminGuard>
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 overflow-y-auto p-6">
        <div>
          <h1 className="flex items-center gap-2 text-lg font-semibold">
            <Settings size={18} className="text-primary" />
            Settings
          </h1>
          <p className="text-sm text-base-content/60">
            Platform settings an administrator can change without editing server files. A value set here wins over the
            server environment; Reset hands control back to it. Startup settings such as the database, JWT secret and
            storage stay in the server&apos;s configuration.
          </p>
        </div>

        {error && (
          <div role="alert" className="alert alert-error">
            <span className="text-sm">{error}</span>
          </div>
        )}

        {loading && <span className="loading loading-spinner loading-md self-center text-primary" />}

        {groups.map(({ group, items }) => (
          <section key={group} className="flex flex-col gap-4 rounded-box border border-base-300 bg-base-100 p-4">
            <h2 className="text-base font-semibold">{group}</h2>
            {items.map((setting) => (
              <SettingRow
                key={setting.key}
                setting={setting}
                busy={busyKey === setting.key}
                onSave={save}
                onReset={reset}
              />
            ))}
            {group === "Logic generator" && (
              <div className="flex flex-col gap-2 border-t border-base-300 pt-4">
                <div className="flex flex-wrap items-center gap-3">
                  <button type="button" className="btn btn-outline btn-sm" disabled={testing} onClick={testConnection}>
                    {testing ? <span className="loading loading-spinner loading-xs" /> : "Test connection"}
                  </button>
                  <span className="text-xs text-base-content/60">
                    Asks the server for its model list with the saved key. It does not generate anything.
                  </span>
                </div>
                {connection && (
                  <div role="alert" className={`alert ${connection.ok ? "alert-success" : "alert-error"} alert-soft`}>
                    <span className="text-sm">{connection.message}</span>
                  </div>
                )}
              </div>
            )}
          </section>
        ))}
      </main>
    </AdminGuard>
  );
}
