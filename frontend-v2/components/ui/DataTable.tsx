"use client";

import { useMemo, useState, type ReactNode } from "react";

export interface DataTableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => ReactNode;
  className?: string;
}

interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  loading?: boolean;
  emptyMessage?: string;
  /** Enables client-side pagination when set; omit for a plain unpaginated table. */
  pageSize?: number;
  maxHeightClass?: string;
}

const ROWS_PER_PAGE_OPTIONS = [10, 25, 50, 100];

/**
 * Canonical data table — daisyUI `table` + optional client-side pagination.
 * Every table in this app (Worker Monitor, Manage Member, the Release alarm
 * log) was hand-rolling its own `<table>` + pager; this is the shared
 * version new tables should build on instead of re-deriving pagination math
 * per page. Sorting/server-side pagination are deliberately out of scope —
 * no page has needed them yet.
 */
export function DataTable<T>({
  columns,
  rows,
  rowKey,
  loading,
  emptyMessage = "No data.",
  pageSize,
  maxHeightClass,
}: DataTableProps<T>) {
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(pageSize ?? rows.length);

  const pageCount = pageSize ? Math.max(1, Math.ceil(rows.length / rowsPerPage)) : 1;
  // Derived, not stored — if `rows` shrinks (a search filter narrowing the
  // result set) while sitting on a later page, clamp instead of showing an
  // empty page until the user manually navigates back.
  const clampedPage = Math.min(page, pageCount - 1);

  const paginated = useMemo(() => {
    if (!pageSize) return rows;
    return rows.slice(clampedPage * rowsPerPage, clampedPage * rowsPerPage + rowsPerPage);
  }, [rows, clampedPage, rowsPerPage, pageSize]);

  const from = clampedPage * rowsPerPage + 1;
  const to = Math.min(rows.length, clampedPage * rowsPerPage + rowsPerPage);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-16">
        <span className="loading loading-spinner loading-lg text-primary" />
      </div>
    );
  }

  return (
    <div className="rounded-box border border-base-300 bg-base-100">
      <div className={`overflow-x-auto ${maxHeightClass ? `${maxHeightClass} overflow-y-auto` : ""}`}>
        <table className="table table-sm table-pin-rows">
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key} className={col.className}>
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="py-8 text-center text-base-content/50">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              paginated.map((row) => (
                <tr key={rowKey(row)}>
                  {columns.map((col) => (
                    <td key={col.key} className={col.className}>
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {pageSize && rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-base-300 px-3 py-2">
          <span className="text-xs text-base-content/60">
            {from}-{to} of {rows.length}
          </span>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-base-content/60">
              Rows per page:
              <select
                value={rowsPerPage}
                onChange={(e) => {
                  setRowsPerPage(Number(e.target.value));
                  setPage(0);
                }}
                className="select select-xs"
              >
                {ROWS_PER_PAGE_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <div className="join">
              <button
                type="button"
                disabled={clampedPage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="join-item btn btn-xs"
              >
                «
              </button>
              <button type="button" className="join-item btn btn-xs btn-disabled font-mono">
                {clampedPage + 1} / {pageCount}
              </button>
              <button
                type="button"
                disabled={clampedPage >= pageCount - 1}
                onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                className="join-item btn btn-xs"
              >
                »
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
