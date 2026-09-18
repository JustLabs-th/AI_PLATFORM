import { AlarmChart } from "@/components/release/AlarmChart";
import { DowntimeChart } from "@/components/release/DowntimeChart";
import { DeployHeatmap } from "@/components/release/DeployHeatmap";
import { AlarmDetailTable } from "@/components/release/AlarmDetailTable";

/**
 * Release alarm system dashboard — ported from frontend/app/index/release/page.tsx.
 * NOTE: every number on this page is deterministic mock data (see
 * lib/releaseMock.ts) — ai-service has no alarm/downtime/deploy-history
 * endpoint yet, and neither did the page this was ported from. Kept as a
 * visual port on explicit direction rather than rebuilt against a real
 * contract that doesn't exist.
 */
export default function ReleasePage() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 overflow-y-auto p-6">
      <h1 className="text-lg font-semibold">Release alarm system</h1>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-box border border-base-300 bg-base-100 p-4">
          <p className="mb-3 text-sm font-semibold">Alarm System Triggers</p>
          <AlarmChart />
        </div>
        <div className="rounded-box border border-base-300 bg-base-100 p-4">
          <p className="mb-3 text-sm font-semibold">Downtime</p>
          <DowntimeChart />
        </div>
      </div>

      <div className="rounded-box border border-base-300 bg-base-100 p-4">
        <p className="mb-3 text-sm font-semibold">Deploy</p>
        <DeployHeatmap seed={51102026} unitLabel="deploys" />
      </div>

      <div className="rounded-box border border-base-300 bg-base-100 p-4">
        <p className="text-sm font-semibold">AI Alarm Detail Log</p>
        <p className="mb-3 text-xs text-base-content/60">
          List of issues detected by AI at each station across production lines
        </p>
        <AlarmDetailTable />
      </div>
    </main>
  );
}
