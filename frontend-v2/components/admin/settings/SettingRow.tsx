"use client";

import { useState } from "react";
import { canSaveSetting, sourceLabel, type PlatformSetting } from "@/lib/adminSettingsApi";

interface SettingRowProps {
  setting: PlatformSetting;
  busy: boolean;
  onSave: (key: string, value: string) => Promise<boolean>;
  onReset: (key: string) => Promise<boolean>;
}

/** One editable setting. A secret is write-only: it shows whether it is set, never its value. */
export function SettingRow({ setting, busy, onSave, onReset }: SettingRowProps) {
  // `null` means "show what the server reports"; a string is what the person has typed.
  const [typed, setTyped] = useState<string | null>(null);
  const draft = typed ?? (setting.secret ? "" : setting.value);
  const dirty = typed !== null && canSaveSetting(setting, draft);

  const save = async () => {
    if (await onSave(setting.key, draft.trim())) setTyped(null);
  };
  const reset = async () => {
    if (await onReset(setting.key)) setTyped(null);
  };

  const placeholder = setting.secret ? (setting.configured ? "Set — type a new key to replace it" : "Not set") : "";

  return (
    <fieldset className="fieldset">
      <legend className="fieldset-legend flex flex-wrap items-center gap-2">
        {setting.label}
        <span className={`badge badge-sm ${setting.source === "database" ? "badge-info" : "badge-ghost"}`}>
          {sourceLabel(setting.source)}
        </span>
      </legend>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type={setting.secret ? "password" : "text"}
          autoComplete="off"
          spellCheck={false}
          className="input w-full font-mono text-sm sm:flex-1"
          value={draft}
          placeholder={placeholder}
          disabled={busy}
          onChange={(event) => setTyped(event.target.value)}
          aria-label={setting.label}
        />
        <div className="flex gap-2">
          <button type="button" className="btn btn-primary btn-sm sm:btn-md" disabled={busy || !dirty} onClick={save}>
            {busy ? <span className="loading loading-spinner loading-xs" /> : "Save"}
          </button>
          {setting.source === "database" && (
            <button type="button" className="btn btn-outline btn-sm sm:btn-md" disabled={busy} onClick={reset}>
              Reset
            </button>
          )}
        </div>
      </div>
      <p className="label whitespace-normal text-xs text-base-content/60">{setting.help}</p>
      {setting.source === "database" && setting.updated_at && (
        <p className="label font-mono text-xs text-base-content/50">
          Changed {new Date(setting.updated_at).toLocaleString()}
        </p>
      )}
    </fieldset>
  );
}
