// ${KEY} secret-binding references in Workflow tool configs. The pattern must
// stay identical to ai-service (usecase/workflow/secret_bindings.go) and the
// Edge (workflow_secrets.go, python_tools/tools.py), or the Deploy dialog would
// ask for a different set of keys than the backend requires.
const SECRET_REFERENCE_SOURCE = "\\$\\{([A-Z0-9_]{1,128})\\}";

export function isSecretBindingOnly(value: unknown): boolean {
  return typeof value === "string" && new RegExp(`^${SECRET_REFERENCE_SOURCE}$`).test(value);
}

function collect(value: unknown, found: Set<string>): void {
  if (typeof value === "string") {
    for (const match of value.matchAll(new RegExp(SECRET_REFERENCE_SOURCE, "g"))) {
      found.add(match[1]);
    }
  } else if (Array.isArray(value)) {
    value.forEach((item) => collect(item, found));
  } else if (value && typeof value === "object") {
    Object.values(value).forEach((item) => collect(item, found));
  }
}

/**
 * Sorted secret keys referenced by the tool configs of a published definition
 * (the API `definition_json` shape). python_main nodes are skipped, matching
 * what the Edge binds. Untrusted input: anything malformed yields no keys.
 */
export function secretReferences(definition: unknown): string[] {
  const nodes = (definition as { nodes?: unknown } | null)?.nodes;
  if (!Array.isArray(nodes)) return [];
  const found = new Set<string>();
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const { type, data } = node as { type?: unknown; data?: { config?: unknown } };
    if (type === "python_main") continue;
    collect(data?.config, found);
  }
  return [...found].sort();
}
