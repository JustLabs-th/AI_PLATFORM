'use client';

import { aiFetch } from '@/lib/aiAuth';

export type ProjectRole = 'owner' | 'member';

/** Project member as returned by ai-service (`GET /projects/{key}/members`). */
export interface ProjectMember {
  project_id: string;
  user_id: string;
  employee_id?: string;
  user_name?: string;
  role: ProjectRole;
  created_at: string;
}

export interface AddProjectMemberInput {
  employeeId: string;
  role: ProjectRole;
}

export class ProjectMembersApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = 'ProjectMembersApiError';
  }
}

const unwrap = <T,>(body: unknown): T =>
  body && typeof body === 'object' && 'data' in body ? (body as { data: T }).data : (body as T);

async function request<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const response = await aiFetch(path, init);
  const text = await response.text();
  let body: unknown = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { detail: text };
  }
  if (!response.ok) {
    const record = (body ?? {}) as Record<string, unknown>;
    const message =
      (typeof record.detail === 'string' && record.detail) ||
      (typeof record.title === 'string' && record.title) ||
      (typeof record.message === 'string' && record.message) ||
      (typeof record.error === 'string' && record.error) ||
      `Request failed (${response.status})`;
    throw new ProjectMembersApiError(message, response.status);
  }
  return unwrap<T>(body);
}

const membersPath = (projectKey: string) =>
  `/projects/${encodeURIComponent(projectKey)}/members`;
const memberPath = (projectKey: string, userId: string) =>
  `${membersPath(projectKey)}/${encodeURIComponent(userId)}`;

export const projectMembersApi = {
  list: (projectKey: string) => request<ProjectMember[]>(membersPath(projectKey)),

  add: (projectKey: string, input: AddProjectMemberInput) =>
    request<ProjectMember | null>(membersPath(projectKey), {
      method: 'POST',
      body: { employee_id: input.employeeId.trim(), role: input.role },
    }),

  updateRole: (projectKey: string, userId: string, role: ProjectRole) =>
    request<ProjectMember | null>(memberPath(projectKey, userId), {
      method: 'PATCH',
      body: { role },
    }),

  remove: (projectKey: string, userId: string) =>
    request<null>(memberPath(projectKey, userId), { method: 'DELETE' }),
};
