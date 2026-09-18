import type { ModelVersion } from "@/lib/modelsApi";
import type { FlowData, FlowNode } from "./types";

/**
 * Resolves which model version a Model node actually runs — same "pinned
 * `model_key`, else the compatible-task version with the highest
 * `version_num`" logic `ModelConfig.tsx` uses to populate its own Model
 * `<select>`, factored out so the pre-deploy class-name check (below) stays
 * in sync with it rather than re-deriving its own copy.
 */
export function resolveModelVersion(
  config: Record<string, unknown> | undefined,
  versions: ModelVersion[]
): ModelVersion | undefined {
  const task = String(config?.task || "detect");
  const compatible = versions.filter((v) => (v.task_type || "detect") === task);
  const modelKey = config?.model_key;
  if (modelKey) return compatible.find((v) => v.id === modelKey);
  return compatible.reduce<ModelVersion | undefined>(
    (latest, v) => (!latest || v.version_num > latest.version_num ? v : latest),
    undefined
  );
}

export function resolveModelClassNames(
  config: Record<string, unknown> | undefined,
  versions: ModelVersion[]
): string[] {
  const names = resolveModelVersion(config, versions)?.output_metadata?.class_names;
  return Array.isArray(names) ? names.filter((n): n is string => typeof n === "string" && Boolean(n.trim())) : [];
}

/** Every class name every Model node in the Workflow currently resolves to, deduplicated. */
export function collectConfiguredClassNames(nodes: FlowNode<FlowData>[], versions: ModelVersion[]): Set<string> {
  const set = new Set<string>();
  for (const node of nodes) {
    if (node.data.toolType !== "model") continue;
    for (const name of resolveModelClassNames(node.data.config as Record<string, unknown> | undefined, versions)) {
      set.add(name);
    }
  }
  return set;
}

// Matches `event.class_name == "x"` / `!= 'x'` in either operand order, and
// the same comparison against a correlated model result's
// `event.models["key"].objects[i].class_name`. Deliberately string-literal
// based (a regex over source text, not a real Python parse) — it catches
// the common case (a hardcoded class name compared for equality) and says
// nothing about names built dynamically, which is an acceptable trade-off
// for a non-blocking heads-up, not a strict linter.
const CLASS_NAME_COMPARISON = /class_name\s*(?:==|!=)\s*["']([^"']+)["']|["']([^"']+)["']\s*(?:==|!=)\s*[\w.[\]"']*class_name/g;

/** Every string literal `main.py` compares against some `class_name` attribute, deduplicated. */
export function extractReferencedClassNames(code: string): string[] {
  const found = new Set<string>();
  for (const match of code.matchAll(CLASS_NAME_COMPARISON)) {
    const name = match[1] ?? match[2];
    if (name) found.add(name);
  }
  return Array.from(found);
}

/**
 * Class names `main.py` checks for that don't exist on any Model node
 * currently configured in the Workflow — usually a typo, or code left over
 * from before a model was swapped/retrained with different classes. Purely
 * a heads-up: a name this misses (built dynamically, or checked some other
 * way) isn't a sign the code is fine, and a name this flags isn't
 * necessarily broken (it could be intentionally dead/defensive code) — show
 * it as a warning to confirm, not a hard error to fix before deploying.
 */
export function findUnknownClassNames(
  code: string,
  nodes: FlowNode<FlowData>[],
  versions: ModelVersion[]
): string[] {
  const known = collectConfiguredClassNames(nodes, versions);
  return extractReferencedClassNames(code).filter((name) => !known.has(name));
}
