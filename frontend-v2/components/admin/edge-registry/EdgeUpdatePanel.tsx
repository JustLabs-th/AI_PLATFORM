"use client";

import { useState } from "react";
import type { RegistryEdge } from "@/lib/edgeRegistryApi";
import { compareEdgeVersions, edgeUpdatesApi, isUpdateActive } from "@/lib/edgeUpdatesApi";
import { useEdgeUpdates } from "@/hooks/useEdgeUpdates";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import { PublishEdgeRelease } from "./PublishEdgeRelease";

export function EdgeUpdatePanel({ edges }: { edges: RegistryEdge[] }) {
  const [selected, setSelected] = useState("");
  const edgeKey = edges.some((edge) => edge.edge_key === selected) ? selected : edges[0]?.edge_key ?? "";
  const [releaseId, setReleaseId] = useState("");
  const [allowDowngrade, setAllowDowngrade] = useState(false);
  const { overview, releases, loading, error, busy, perform } = useEdgeUpdates(edgeKey);
  const { confirm, dialog } = useConfirmDialog();
  const device = overview?.device;
  const compatible = releases.filter((release) => device && release.runtime_fingerprint === device.runtime_fingerprint
    && release.architecture === device.architecture && release.key_id === device.key_id);
  const target = compatible.find((release) => release.id === releaseId);
  const active = overview?.jobs.some(isUpdateActive) ?? false;
  const difference = target && overview ? compareEdgeVersions(target.version, overview.running_version) : 0;

  const update = async () => {
    if (!target || !(await confirm(`Update this Edge to ${target.version}? Running Workflows will restart. The update waits for previews and deployment changes to finish.`))) return;
    await perform(() => edgeUpdatesApi.update(edgeKey, target.id, allowDowngrade));
  };
  const policy = async (mode: "manual" | "auto_idle") => {
    if (mode === "auto_idle" && !(await confirm("Enable automatic updates to the newest compatible signed release when this Edge has no active Workflows or previews?"))) return;
    if (mode === "manual" && active && !(await confirm("Use manual policy for future updates? The existing update request will continue; changing policy does not cancel it."))) return;
    await perform(() => edgeUpdatesApi.policy(edgeKey, mode));
  };

  return (
    <section className="card card-border bg-base-100" aria-labelledby="edge-updates-title">
      <div className="card-body gap-3 p-4">
        <h2 id="edge-updates-title" className="card-title text-base">Edge updates</h2>
        <label className="flex flex-col gap-1 text-xs">Device
          <select className="select select-sm w-full" value={edgeKey} disabled={busy || !edges.length}
            onChange={(event) => { setSelected(event.target.value); setReleaseId(""); setAllowDowngrade(false); }}>
            {!edges.length && <option value="">No registered Edges</option>}
            {edges.map((edge) => <option key={edge.id} value={edge.edge_key}>{edge.name} ({edge.edge_key})</option>)}
          </select>
        </label>
        {error && <div role="alert" className="alert alert-error text-sm">{error}</div>}
        {loading && <p role="status" className="text-sm">Loading update status…</p>}
        {overview && <>
          <p className="text-sm">Running version: <strong>{overview.running_version || "Not reported"}</strong></p>
          {!overview.enabled && <div role="alert" className="alert alert-warning text-sm">Release signing verification is not configured on the server.</div>}
          {overview.enabled && !overview.ready && <div role="alert" className="alert alert-info text-sm">This device needs the signed-updater bootstrap before remote updates can run.</div>}
          <label className="flex flex-col gap-1 text-xs">Update policy
            <select className="select select-sm w-full" value={overview.policy} disabled={busy || !overview.enabled}
              onChange={(event) => void policy(event.target.value as "manual" | "auto_idle")}>
              <option value="manual">Manual updates only</option>
              <option value="auto_idle">Auto when idle</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs">Compatible release
            <select className="select select-sm w-full" value={target?.id ?? ""} disabled={busy || !overview.ready || active}
              onChange={(event) => setReleaseId(event.target.value)}>
              <option value="">{compatible.length ? "Choose a version" : "No compatible signed releases"}</option>
              {compatible.map((release) => <option key={release.id} value={release.id}>{release.version}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" className="checkbox checkbox-sm" checked={allowDowngrade} disabled={busy || active}
              onChange={(event) => setAllowDowngrade(event.target.checked)} />Allow a version downgrade
          </label>
          <div className="card-actions">
            <button type="button" className="btn btn-sm" onClick={() => void update()}
              disabled={busy || !overview.ready || active || !target || difference === 0 || (difference < 0 && !allowDowngrade)}>
              {busy ? "Working…" : "Update now"}
            </button>
          </div>
          <div aria-live="polite" className="space-y-1 text-xs">
            {!overview.jobs.length && <p className="text-base-content/60">No update requests yet.</p>}
            {overview.jobs.slice(0, 5).map((job) => <p key={job.id}>
              <strong>{job.version}</strong> · {job.state.replaceAll("_", " ")}
              {job.error_code && ` · ${job.error_code.replaceAll("_", " ")}`}
            </p>)}
          </div>
        </>}
        <PublishEdgeRelease busy={busy} perform={perform} />
      </div>
      {dialog}
    </section>
  );
}
