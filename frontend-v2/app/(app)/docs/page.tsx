import { BookOpen, Boxes, Cpu, Layers, Lock, Server, ShieldCheck } from "lucide-react";

const systems = [
  {
    name: "frontend / frontend-v2",
    icon: Layers,
    body:
      "Next.js App Router UI. Authoring, dashboards, and operations. Never runs Python, training, or inference, and never holds Edge/service secrets.",
  },
  {
    name: "ai-service",
    icon: Server,
    body:
      "Go backend and workflow control plane. Owns auth, all domain data, immutable versioning, dependency resolution, and orchestration of workers and Edges.",
  },
  {
    name: "ai-worker",
    icon: Cpu,
    body:
      "Stateless, pull-based GPU worker. Claims training/prediction jobs and uploads verified artifacts.",
  },
  {
    name: "edge-agent",
    icon: Boxes,
    body:
      "On-device runtime, one process per Edge. Installs locked runtimes, runs published Workflows, and delivers Events durably.",
  },
];

const invariants = [
  "Frontend, backend, worker, and Edge runtime are separate deployable systems.",
  "Projects own datasets, labels, models, Workflows, deployments, and Events. The system owns the central Edge Registry; admins assign an Edge to at most one project at a time.",
  "Workflow drafts are editable; published Workflow versions are immutable.",
  "One Edge may run multiple Workflow deployments; one deployment targets exactly one Edge.",
  "Backend owns authorization, dependency resolution, versioning, and orchestration.",
  "Edge Agent owns local devices, package installation, sandboxed execution, and process lifecycle.",
  "Secrets are referenced by binding keys and are never stored in Workflow JSON or frontend code.",
];

const contracts = [
  {
    name: "Auth",
    detail:
      "JWT for users; per-device bearer token for each Edge; shared service token for the worker. Every protected endpoint authorizes on the backend — UI visibility is not authorization.",
  },
  {
    name: "EventEnvelope v1",
    detail:
      "The immutable Workflow-Event contract shared verbatim between edge-agent and ai-service. The server decodes with strict field checking — both sides change together or ingestion breaks.",
  },
  {
    name: "Response envelope",
    detail:
      'AI Service returns { "data": ... }; paginated lists return data/total/limit/offset at the body root. Frontend API modules own the unwrapping.',
  },
];

/**
 * System Architecture reference. The MUI original fetched rendered markdown
 * from `/api/system-docs` — a route that doesn't exist anywhere in the
 * frontend repo, so that page has been non-functional in production. Rather
 * than port a broken fetch, this is a static summary sourced from the
 * workspace CLAUDE.md (the actual source of truth), redesigned in daisyUI.
 */
export default function SystemDocsPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 overflow-y-auto p-6">
      <div className="flex items-center gap-2">
        <BookOpen size={18} className="text-primary" />
        <h1 className="text-lg font-semibold">System Architecture</h1>
      </div>

      <section>
        <h2 className="mb-3 text-sm font-semibold text-base-content/70">Four deployable systems</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {systems.map((system) => {
            const Icon = system.icon;
            return (
              <div key={system.name} className="rounded-box border border-base-300 bg-base-100 p-4">
                <div className="mb-1.5 flex items-center gap-2">
                  <Icon size={15} className="text-primary" />
                  <h3 className="font-mono text-sm font-semibold">{system.name}</h3>
                </div>
                <p className="text-xs leading-relaxed text-base-content/60">{system.body}</p>
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-box border border-base-300 bg-base-100 p-5">
        <div className="mb-3 flex items-center gap-2">
          <ShieldCheck size={15} className="text-primary" />
          <h2 className="text-sm font-semibold text-base-content/70">Product invariants</h2>
        </div>
        <ul className="flex flex-col gap-2">
          {invariants.map((line) => (
            <li key={line} className="flex gap-2 text-sm leading-relaxed">
              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" />
              {line}
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-box border border-base-300 bg-base-100 p-5">
        <div className="mb-3 flex items-center gap-2">
          <Lock size={15} className="text-primary" />
          <h2 className="text-sm font-semibold text-base-content/70">Cross-service contracts</h2>
        </div>
        <div className="flex flex-col divide-y divide-base-300">
          {contracts.map((contract) => (
            <div key={contract.name} className="flex flex-col gap-1 py-3 first:pt-0 last:pb-0">
              <span className="font-mono text-xs font-semibold text-base-content/80">
                {contract.name}
              </span>
              <p className="text-xs leading-relaxed text-base-content/60">{contract.detail}</p>
            </div>
          ))}
        </div>
      </section>

      <p className="text-xs text-base-content/40">
        Source of truth: workspace <code className="font-mono">CLAUDE.md</code> and{" "}
        <code className="font-mono">plan.md</code>. This page summarizes them; it does not fetch
        live content.
      </p>
    </main>
  );
}
