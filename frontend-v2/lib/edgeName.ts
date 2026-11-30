/** Mirrors ai-service's Edge display-name rule (usecase/edge Rename): 1-100 characters, no control characters. */
export const MAX_EDGE_NAME_LENGTH = 100;

/** Returns the trimmed name, or null when the backend would reject it. */
export function normalizeEdgeName(raw: string): string | null {
  const name = raw.trim();
  if (!name || [...name].length > MAX_EDGE_NAME_LENGTH) return null;
  if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) return null;
  return name;
}
