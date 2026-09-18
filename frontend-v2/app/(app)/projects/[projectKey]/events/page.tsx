"use client";

import { useParams } from "next/navigation";
import { useEvents } from "@/hooks/useEvents";
import { useProjectEdges } from "@/hooks/useProjectEdges";
import { EventFilters } from "@/components/projects/events/EventFilters";
import { EventRow } from "@/components/projects/events/EventRow";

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

  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <h1 className="text-lg font-semibold">Event History</h1>

      <EventFilters filters={filters} catalog={catalog} edges={edges} onChange={setFilter} />

      {error && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-x-auto rounded-box border border-base-300">
        <table className="table-sm table">
          <thead>
            <tr>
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
                <td colSpan={8} className="py-10 text-center">
                  <span className="loading loading-spinner text-primary" />
                </td>
              </tr>
            ) : events.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-10 text-center text-sm text-base-content/40">
                  No events match these filters.
                </td>
              </tr>
            ) : (
              events.map((event) => (
                <EventRow key={event.event_id} projectKey={projectKey} event={event} />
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
