"use client";

interface EventConfigProps {
  config: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
}

export function EventConfig({ config, onChange }: EventConfigProps) {
  const set = (k: string, v: unknown) => onChange({ ...config, [k]: v });
  const persistence = (config.persistence_mode as string) || "full_payload";
  const schemaText =
    (config.output_schema_text as string) ??
    JSON.stringify(config.output_schema ?? { type: "object", properties: {} }, null, 2);

  return (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-xs text-base-content/60">
          Event type <span className="text-error">*</span>
        </span>
        <input
          type="text"
          className="input input-sm font-mono"
          placeholder="safety.person_detected"
          value={String(config.event_type ?? "")}
          onChange={(e) => set("event_type", e.target.value)}
        />
        <span className="text-[0.7rem] text-base-content/40">
          lowercase, dot/underscore/dash, 3–128 chars.
        </span>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs text-base-content/60">Schema version</span>
        <input
          type="number"
          min={1}
          className="input input-sm"
          value={Number(config.schema_version ?? 1)}
          onChange={(e) => set("schema_version", Number(e.target.value) || 1)}
        />
        <span className="text-[0.7rem] text-base-content/40">
          Bump when the payload contract changes incompatibly.
        </span>
      </label>

      <label className="flex flex-col gap-1">
        <span className="text-xs text-base-content/60">Persistence</span>
        <select
          className="select select-sm"
          value={persistence}
          onChange={(e) => set("persistence_mode", e.target.value)}
        >
          <option value="none">Do not retain payload</option>
          <option value="full_payload">Retain full payload</option>
        </select>
      </label>

      {persistence !== "none" && (
        <label className="flex flex-col gap-1">
          <span className="text-xs text-base-content/60">Retention (days)</span>
          <input
            type="number"
            min={1}
            max={3650}
            className="input input-sm"
            value={Number(config.retention_days ?? 30)}
            onChange={(e) => set("retention_days", Number(e.target.value) || 30)}
          />
        </label>
      )}

      <label className="flex flex-col gap-1">
        <span className="text-xs text-base-content/60">Payload JSON Schema</span>
        <textarea
          rows={8}
          className="textarea textarea-sm font-mono"
          value={schemaText}
          onChange={(e) => {
            try {
              const parsed = JSON.parse(e.target.value);
              const next = { ...config, output_schema: parsed };
              delete (next as Record<string, unknown>).output_schema_text;
              onChange(next);
            } catch {
              onChange({ ...config, output_schema_text: e.target.value });
            }
          }}
        />
        <span className="text-[0.7rem] text-base-content/40">
          Root must be an object with <span className="font-mono">type: object</span>.
        </span>
      </label>
    </div>
  );
}
