import type { ComponentType } from "react";

interface ComingSoonSectionProps {
  title: string;
  icon: ComponentType<{ size?: number; className?: string }>;
}

/** Placeholder body for a project sub-section not built yet — see lib/projectNavigation.ts. */
export function ComingSoonSection({ title, icon: Icon }: ComingSoonSectionProps) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <Icon size={32} className="text-base-content/30" />
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="max-w-sm text-sm text-base-content/50">
        This section isn&apos;t built yet — see <code className="font-mono">plan.md</code> Phase 14.
      </p>
    </main>
  );
}
