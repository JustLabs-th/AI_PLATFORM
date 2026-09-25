import type { JsonMap, ToolManifest } from "./types";

/**
 * Fills every config field the node does not set with its tool's default:
 * `default_config` first, then each `config_schema` property's `default`.
 *
 * The backend tool registry publishes defaults only inside `config_schema`,
 * and config panels render those defaults without writing them — so without
 * this, a node can look complete on screen while its stored config is empty,
 * and publishing fails backend validation (e.g. an Event node missing
 * schema_version / output_schema / persistence_mode).
 */
export function withConfigDefaults(
  config: JsonMap | undefined,
  tool: ToolManifest | undefined
): { config: JsonMap; changed: boolean } {
  const next: JsonMap = { ...(config ?? {}) };
  let changed = false;
  const fill = (key: string, value: unknown) => {
    if (next[key] !== undefined || value === undefined) return;
    next[key] = structuredClone(value);
    changed = true;
  };
  for (const [key, value] of Object.entries(tool?.default_config ?? {})) fill(key, value);
  for (const [key, property] of Object.entries(tool?.config_schema?.properties ?? {})) {
    fill(key, property.default);
  }
  return { config: next, changed };
}
