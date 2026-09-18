"use client";

import type { JsonSchema, JsonSchemaProperty } from "@/lib/workflowEditor/types";

interface GenericConfigProps {
  schema?: JsonSchema;
  config: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
}

/**
 * JSON-schema-driven config form (daisyUI). Covers string / number /
 * boolean / enum from the tool manifest's `config_schema`. Rich per-tool
 * editors (camera zones, model tracking, secret bindings) come in a later
 * slice; this is the fallback for every tool until then.
 */
export function GenericConfig({ schema, config, onChange }: GenericConfigProps) {
  const properties = Object.entries(schema?.properties ?? {});
  const required = new Set(schema?.required ?? []);

  if (properties.length === 0) {
    return (
      <p className="rounded-box border border-base-300 bg-base-200/40 p-3 text-xs text-base-content/50">
        This tool has no static configuration — call its functions from a Python block.
      </p>
    );
  }

  const set = (key: string, value: unknown) => onChange({ ...config, [key]: value });

  return (
    <div className="flex flex-col gap-3">
      {properties.map(([key, prop]: [string, JsonSchemaProperty]) => {
        const type = prop.type ?? "string";
        const value = config[key] ?? prop.default ?? "";
        const label = (
          <span className="text-xs text-base-content/70">
            {prop.title || key}
            {required.has(key) && <span className="text-error"> *</span>}
          </span>
        );

        if (type === "boolean") {
          return (
            <label key={key} className="flex items-center gap-2">
              <input
                type="checkbox"
                className="checkbox checkbox-sm checkbox-primary"
                checked={Boolean(value)}
                onChange={(e) => set(key, e.target.checked)}
              />
              {label}
            </label>
          );
        }

        if (Array.isArray(prop.enum) && prop.enum.length > 0) {
          return (
            <label key={key} className="flex flex-col gap-1">
              {label}
              <select
                className="select select-sm"
                value={String(value)}
                onChange={(e) => set(key, e.target.value)}
              >
                {prop.enum.map((opt) => (
                  <option key={String(opt)} value={String(opt)}>
                    {String(opt)}
                  </option>
                ))}
              </select>
              {prop.description && (
                <span className="text-[0.7rem] text-base-content/40">{prop.description}</span>
              )}
            </label>
          );
        }

        if (type === "integer" || type === "number") {
          return (
            <label key={key} className="flex flex-col gap-1">
              {label}
              <input
                type="number"
                className="input input-sm"
                min={prop.minimum}
                max={prop.maximum}
                value={value === "" ? "" : Number(value)}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (raw === "") return set(key, "");
                  set(key, type === "integer" ? parseInt(raw, 10) : parseFloat(raw));
                }}
              />
              {prop.description && (
                <span className="text-[0.7rem] text-base-content/40">{prop.description}</span>
              )}
            </label>
          );
        }

        return (
          <label key={key} className="flex flex-col gap-1">
            {label}
            <input
              type="text"
              className="input input-sm"
              value={String(value)}
              onChange={(e) => set(key, e.target.value)}
            />
            {prop.description && (
              <span className="text-[0.7rem] text-base-content/40">{prop.description}</span>
            )}
          </label>
        );
      })}
    </div>
  );
}
