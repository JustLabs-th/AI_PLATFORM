"use client";

import { useState } from "react";
import { useParams } from "next/navigation";
import { Database } from "lucide-react";
import { useEvents } from "@/hooks/useEvents";
import { useProjectEdges } from "@/hooks/useProjectEdges";
import { AddToDatasetDialog } from "@/components/projects/events/AddToDatasetDialog";
import { EventFilters } from "@/components/projects/events/EventFilters";
import { EventRow } from "@/components/projects/events/EventRow";
import { MAX_SELECTED_EVENTS, togglePage, toggleSelected } from "@/lib/eventImport";

/**
 * Event History — retained Workflow Events, filterable by type / edge /
 * camera key, server-paginated. Expand a row for its evidence (presigned
 * snapshot / clip URLs) and payload JSON (present only when the published
 * Event contract uses `full_payload`).
 */
export default function EventHistoryPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { events, total, page, pageSize, filters, catalog, loading, error, setFilter, setPage } =
    useEvents(projectKey);
  const { edges } = useProjectEdges(projectKey);
  // Selection survives paging and filter changes, so one batch can span several pages.
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [addOpen, setAddOpen] = useState(false);

  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const pageIds = events.map((event) => event.event_id);
  const pageAllSelected = pageIds.length > 0 && pageIds.every((id) => selected.has(id));

  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-lg font-semibold">Event History</h1>
        <div className="flex items-center gap-2">
          {selected.size > 0 && (
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set())}>
              Clear ({selected.size})
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline btn-sm"
            disabled={selected.size === 0}
            onClick={() => setAddOpen(true)}
            title={`Select up to ${MAX_SELECTED_EVENTS} events, then copy their snapshots into a dataset`}
          >
            <Database size={14} /> Add to dataset
          </button>
        </div>
      </div>

      <EventFilters filters={filters} catalog={catalog} edges={edges} onChange={setFilter} />

      {/* Mounted only while open so each use starts from a clean form. */}
      {addOpen && (
        <AddToDatasetDialog
          projectKey={projectKey}
          open
          eventIds={Array.from(selected)}
          onClose={() => setAddOpen(false)}
          onImported={() => setSelected(new Set())}
        />
      )}

      {error && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-x-auto rounded-box border border-base-300">
        <table className="table-sm table">
          <thead>
            <tr>
              <th className="w-8">
                <input
                  type="checkbox"
                  className="checkbox checkbox-xs"
                  checked={pageAllSelected}
                  onChange={() => setSelected((current) => togglePage(current, pageIds))}
                  disabled={events.length === 0}
                  aria-label="Select all events on this page"
                />
              </th>
              <th />
              <th>Type</th>
              <th>Occurred</th>
              <th>Camera</th>
              <th>Edge</th>
              <th>Tool</th>
              <th>Schema</th>
              <th>Persistence</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={9} className="py-10 text-center">
                  <span className="loading loading-spinner text-primary" />
                </td>
              </tr>
            ) : events.length === 0 ? (
              <tr>
                <td colSpan={9} className="py-10 text-center text-sm text-base-content/40">
                  No events match these filters.
                </td>
              </tr>
            ) : (
              events.map((event) => (
                <EventRow
                  key={event.event_id}
                  projectKey={projectKey}
                  event={event}
                  selected={selected.has(event.event_id)}
                  onToggleSelected={() => setSelected((current) => toggleSelected(current, event.event_id))}
                />
              ))
            )}
          </tbody>
        </table>
      </div>

      {total > pageSize && (
        <div className="flex items-center justify-between text-xs text-base-content/60">
          <span className="font-mono">
            {page * pageSize + 1}–{Math.min((page + 1) * pageSize, total)} of {total}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage(Math.max(0, page - 1))}
              disabled={page === 0}
              className="btn btn-ghost btn-sm"
            >
              Prev
            </button>
            <span className="font-mono">
              {page + 1} / {pageCount}
            </span>
            <button
              type="button"
              onClick={() => setPage(Math.min(pageCount - 1, page + 1))}
              disabled={page >= pageCount - 1}
              className="btn btn-ghost btn-sm"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </main>
  );
}
