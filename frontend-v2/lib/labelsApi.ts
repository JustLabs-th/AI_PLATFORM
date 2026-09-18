import { aiFetch } from "@/lib/aiAuth";

export interface Label {
  id: string;
  project_id: string;
  name: string;
  color?: string;
  created_at: string;
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.detail || body?.title || fallback;
}

/**
 * GET /v1/projects/{key}/labels — labels are project-scoped, not
 * dataset-scoped (the same set is shared across every dataset in the
 * project), and list order becomes the model's class index mapping —
 * preserve the order the backend returns, don't re-sort client-side.
 */
export async function listLabels(projectKey: string): Promise<Label[]> {
  const res = await aiFetch(`/projects/${projectKey}/labels`);
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to load labels"));
  return (body.data ?? []) as Label[];
}

export async function createLabel(
  projectKey: string,
  input: { name: string; color: string }
): Promise<Label> {
  const res = await aiFetch(`/projects/${projectKey}/labels`, {
    method: "POST",
    body: { name: input.name.trim(), color: input.color },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to create label"));
  return body.data as Label;
}

export async function updateLabel(
  projectKey: string,
  labelId: string,
  input: { name: string; color: string }
): Promise<Label> {
  const res = await aiFetch(`/projects/${projectKey}/labels/${labelId}`, {
    method: "PATCH",
    body: { name: input.name.trim(), color: input.color },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to update label"));
  return body.data as Label;
}

/** DELETE — does not clean up or reassign existing annotations that used this label; the caller's confirm copy should say so. */
export async function deleteLabel(projectKey: string, labelId: string): Promise<void> {
  const res = await aiFetch(`/projects/${projectKey}/labels/${labelId}`, { method: "DELETE" });
  if (!res.ok && res.status !== 204) {
    throw new Error(await readErrorMessage(res, "Failed to delete label"));
  }
}
