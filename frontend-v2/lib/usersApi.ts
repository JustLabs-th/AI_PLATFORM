import { aiFetch } from "@/lib/aiAuth";
import type { AiUser } from "@/lib/aiAuth";

/** Must match ai-service validatePassword: at least 12 characters, ignoring surrounding spaces. */
export const MIN_PASSWORD_LENGTH = 12;
export const isPasswordLongEnough = (password: string) => [...password.trim()].length >= MIN_PASSWORD_LENGTH;

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  // huma validation errors carry the reason per field ("expected length >= 12"),
  // which the bare detail ("validation failed") hides.
  const details = Array.isArray(body?.errors)
    ? body.errors
        .map((e: { location?: string; message?: string }) =>
          [e.location?.replace(/^body\./, ""), e.message].filter(Boolean).join(": ")
        )
        .filter(Boolean)
        .join("; ")
    : "";
  return [body?.detail || body?.title || fallback, details].filter(Boolean).join(" — ");
}

/** GET /v1/users — a single page of 200 is enough for the current scale (same assumption as listAllUserNames in projectsApi). */
export async function listUsers(): Promise<AiUser[]> {
  const res = await aiFetch("/users?limit=200&offset=0");
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to load users"));
  return (body.data ?? []) as AiUser[];
}

export async function createUser(input: {
  employee_id: string;
  name: string;
  password: string;
  is_system_admin: boolean;
}): Promise<AiUser> {
  const res = await aiFetch("/users", { method: "POST", body: input });
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to create user"));
  return body.data as AiUser;
}

/** employee_id and password can't be changed via update — only name/role, per UpdateUserInputBody. */
export async function updateUser(
  userId: string,
  input: { name: string; is_system_admin: boolean }
): Promise<AiUser> {
  const res = await aiFetch(`/users/${userId}`, { method: "PUT", body: input });
  const body = await res.json();
  if (!res.ok) throw new Error(await readErrorMessage(res, "Failed to update user"));
  return body.data as AiUser;
}

/** Soft-deactivates the account (is_active = false) — it stops being able to log in but isn't purged. */
export async function deactivateUser(userId: string): Promise<void> {
  const res = await aiFetch(`/users/${userId}`, { method: "DELETE" });
  if (!res.ok && res.status !== 204) {
    throw new Error(await readErrorMessage(res, "Failed to deactivate user"));
  }
}

export async function resetUserPassword(userId: string, password: string): Promise<void> {
  const res = await aiFetch(`/users/${userId}/reset-password`, { method: "POST", body: { password } });
  if (!res.ok && res.status !== 204) {
    throw new Error(await readErrorMessage(res, "Failed to reset password"));
  }
}
