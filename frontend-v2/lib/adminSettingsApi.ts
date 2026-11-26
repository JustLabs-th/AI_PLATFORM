import { aiFetch } from "@/lib/aiAuth";

export type SettingKind = "text" | "url" | "seconds" | "secret";
export type SettingSource = "database" | "environment" | "default" | "";

/** One platform setting as ai-service reports it. A secret's `value` is always empty. */
export interface PlatformSetting {
  key: string;
  group: string;
  label: string;
  help: string;
  kind: SettingKind;
  secret: boolean;
  configured: boolean;
  value: string;
  source: SettingSource;
  updated_by?: string;
  updated_at?: string;
}

export interface ConnectionResult {
  ok: boolean;
  status?: number;
  message: string;
}

async function request<T>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<T> {
  const response = await aiFetch(path, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.detail || body.title || body.error || "Settings request failed");
  return body.data as T;
}

const settingPath = (key: string) => `/admin/settings/${encodeURIComponent(key)}`;

/** `/v1/admin/settings` — system admins only; the backend enforces it. */
export const adminSettingsApi = {
  list: (signal?: AbortSignal) => request<PlatformSetting[]>("/admin/settings", { signal }),
  set: (key: string, value: string) => request<PlatformSetting>(settingPath(key), { method: "PUT", body: { value } }),
  clear: (key: string) => request<PlatformSetting>(settingPath(key), { method: "DELETE" }),
  testLogicGenerator: () => request<ConnectionResult>("/admin/settings/logic-generator/test", { method: "POST" }),
};

/** Whether the typed draft is something worth saving for this setting. */
export function canSaveSetting(setting: PlatformSetting, draft: string): boolean {
  const typed = draft.trim();
  if (typed === "") return false;
  return setting.secret ? true : typed !== setting.value;
}

export function sourceLabel(source: SettingSource): string {
  switch (source) {
    case "database":
      return "Set here";
    case "environment":
      return "From server environment";
    case "default":
      return "Built-in default";
    default:
      return "Not set";
  }
}

/** Settings grouped by `group`, keeping the order the server sent. */
export function groupSettings(settings: PlatformSetting[]): { group: string; items: PlatformSetting[] }[] {
  const groups: { group: string; items: PlatformSetting[] }[] = [];
  for (const setting of settings) {
    const found = groups.find((g) => g.group === setting.group);
    if (found) found.items.push(setting);
    else groups.push({ group: setting.group, items: [setting] });
  }
  return groups;
}
