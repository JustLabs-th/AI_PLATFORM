"use client";

import { aiFetch } from "@/lib/aiAuth";

export type ProjectRole = "owner" | "member";

/**
 * `domain.ProjectMember`. `GET /v1/projects/{key}/members`. Adds are by
 * **employee_id** (the person must already have an active SRT AI VISION PLATFORM account),
 * role changes / removals are keyed by `user_id`.
 */
export interface ProjectMember {
  id: string;
  project_id: string;
  user_id: string;
  role: ProjectRole;
  employee_id?: string;
  user_name?: string;
  joined_at?: string;
  created_at: string;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  return body?.detail || body?.title || body?.error || fallback;
}

const base = (projectKey: string) => `/projects/${encodeURIComponent(projectKey)}/members`;

export async function listMembers(projectKey: string): Promise<ProjectMember[]> {
  const res = await aiFetch(base(projectKey));
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(await readError(res, "Failed to load project members"));
  return Array.isArray(body?.data) ? (body.data as ProjectMember[]) : [];
}

export async function addMember(
  projectKey: string,
  input: { employeeId: string; role: ProjectRole }
): Promise<void> {
  const res = await aiFetch(base(projectKey), {
    method: "POST",
    body: { employee_id: input.employeeId, role: input.role },
  });
  if (!res.ok) throw new Error(await readError(res, "Failed to add project member"));
}

export async function updateMemberRole(
  projectKey: string,
  userId: string,
  role: ProjectRole
): Promise<void> {
  const res = await aiFetch(`${base(projectKey)}/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: { role },
  });
  if (!res.ok) throw new Error(await readError(res, "Failed to update member role"));
}

export async function removeMember(projectKey: string, userId: string): Promise<void> {
  const res = await aiFetch(`${base(projectKey)}/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
  if (!res.ok) throw new Error(await readError(res, "Failed to remove project member"));
}
