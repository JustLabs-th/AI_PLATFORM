"use client";

import { useState } from "react";
import { X } from "lucide-react";
import type { EventField } from "@/lib/eventsApi";
import {
  DEFAULT_TABLE_COLUMNS,
  DEFAULT_TABLE_ROWS,
  TABLE_BUILTIN_COLUMNS,
  tableColumnLabel,
  type DashboardWidget,
  type EvidenceKind,
} from "@/lib/dashboardsApi";
import { EVIDENCE_LABEL } from "./EvidenceCell";

const EVIDENCE_KINDS: EvidenceKind[] = ["snapshot", "object_crop", "video"];
const ROW_OPTIONS = [5, 10, 20, 50];
const FIELD_PATH = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/;

interface TableWidgetConfigProps {
  fields: EventField[];
  widget: DashboardWidget;
  onChange: (patch: Partial<DashboardWidget>) => void;
}

/** Table widget settings: which columns (built-in or payload), evidence, row count. */
export function TableWidgetConfig({ fields, widget, onChange }: TableWidgetConfigProps) {
  const [custom, setCustom] = useState("");
  const columns = widget.columns ?? DEFAULT_TABLE_COLUMNS;
  const evidence = widget.evidence ?? [];

  const options = [
    ...Object.keys(TABLE_BUILTIN_COLUMNS),
    ...fields.map((f) => `payload.${f.name}`),
    ...columns.filter((c) => c.startsWith("payload.") && !fields.some((f) => `payload.${f.name}` === c)),
  ];
  const toggleColumn = (column: string) =>
    onChange({ columns: columns.includes(column) ? columns.filter((c) => c !== column) : [...columns, column] });
  const customPath = custom.trim().replace(/^payload\./, "");
  const canAddCustom = FIELD_PATH.test(customPath) && !columns.includes(`payload.${customPath}`);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <span className="text-xs text-base-content/60">Columns (shown after Time, in the order picked)</span>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {options.map((column) => (
            <label key={column} className="flex cursor-pointer items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-xs"
                checked={columns.includes(column)}
                onChange={() => toggleColumn(column)}
              />
              {tableColumnLabel(column)}
            </label>
          ))}
        </div>
        {fields.length === 0 && (
          <p className="text-xs text-base-content/50">
            This Event type declares no payload fields — add one by name below.
          </p>
        )}
        <div className="mt-1 flex gap-2">
          <input
            className="input input-sm flex-1 font-mono"
            placeholder="payload field, e.g. text or result.score"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
          />
          <button
            type="button"
            disabled={!canAddCustom}
            onClick={() => {
              onChange({ columns: [...columns, `payload.${customPath}`] });
              setCustom("");
            }}
            className="btn btn-sm"
          >
            Add
          </button>
        </div>
        {columns.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {columns.map((column) => (
              <span key={column} className="badge badge-outline gap-1 font-mono text-xs">
                {tableColumnLabel(column)}
                <button type="button" aria-label={`Remove ${column}`} onClick={() => toggleColumn(column)}>
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col gap-1">
          <span className="text-xs text-base-content/60">Evidence</span>
          {EVIDENCE_KINDS.map((kind) => (
            <label key={kind} className="flex cursor-pointer items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                className="checkbox checkbox-xs"
                checked={evidence.includes(kind)}
                onChange={() =>
                  onChange({
                    evidence: evidence.includes(kind) ? evidence.filter((k) => k !== kind) : [...evidence, kind],
                  })
                }
              />
              {EVIDENCE_LABEL[kind]}
            </label>
          ))}
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-base-content/60">Rows</span>
          <select
            className="select select-sm"
            value={widget.rows ?? DEFAULT_TABLE_ROWS}
            onChange={(e) => onChange({ rows: Number(e.target.value) })}
          >
            {ROW_OPTIONS.map((n) => (
              <option key={n} value={n}>
                Latest {n} Events
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
