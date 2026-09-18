import { aiFetch } from "@/lib/aiAuth";

export interface Dataset {
  id: string;
  project_id: string;
  name: string;
  description: string;
  created_by?: string;
  created_at: string;
  updated_at: string;
  image_count: number;
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.detail || body?.title || fallback;
}

/** GET /v1/projects/{key}/datasets — each dataset already includes its image count; no separate count query needed. */
export async function listDatasets(projectKey: string): Promise<Dataset[]> {
  const res = await aiFetch(`/projects/${projectKey}/datasets`);
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to load datasets"));
  return (body.data ?? []) as Dataset[];
}

/** POST /v1/projects/{key}/datasets — creates an empty dataset; images are uploaded into it separately. */
export async function createDataset(
  projectKey: string,
  input: { name: string; description: string }
): Promise<Dataset> {
  const res = await aiFetch(`/projects/${projectKey}/datasets`, {
    method: "POST",
    body: { name: input.name.trim(), description: input.description.trim() },
  });
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to create dataset"));
  return body.data as Dataset;
}

/** DELETE /v1/projects/{key}/datasets/{id} — cascades to every image and annotation inside it. */
export async function deleteDataset(projectKey: string, datasetId: string): Promise<void> {
  const res = await aiFetch(`/projects/${projectKey}/datasets/${datasetId}`, { method: "DELETE" });
  if (!res.ok && res.status !== 204) {
    throw new Error(await readErrorMessage(res, "Failed to delete dataset"));
  }
}
