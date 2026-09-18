"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { AiUser } from "@/lib/aiAuth";
import { createUser, deactivateUser, listUsers, resetUserPassword, updateUser } from "@/lib/usersApi";

/**
 * Owns the Manage Member page's data: the active-user list, a client-side
 * name/employee-id search filter, and the three mutations (save, deactivate,
 * reset password). Deactivated accounts are filtered out of the list here
 * (matches frontend's `is_active` filtering) — there is no "show deactivated"
 * view on this page, same as the original.
 */
export function useMembers() {
  const [users, setUsers] = useState<AiUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setError(null);
    try {
      const all = await listUsers();
      setUsers(all.filter((u) => u.is_active));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load members.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    Promise.resolve().then(() => void load());
  }, [load]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return users;
    return users.filter(
      (u) => u.name.toLowerCase().includes(query) || u.employee_id.toLowerCase().includes(query)
    );
  }, [users, search]);

  const counts = useMemo(() => {
    const admins = users.filter((u) => u.is_system_admin).length;
    return { total: users.length, admins, users: users.length - admins };
  }, [users]);

  const save = useCallback(
    async (input: { userId?: string; employee_id: string; name: string; password: string; is_system_admin: boolean }) => {
      if (input.userId) {
        await updateUser(input.userId, { name: input.name, is_system_admin: input.is_system_admin });
      } else {
        await createUser({
          employee_id: input.employee_id,
          name: input.name,
          password: input.password,
          is_system_admin: input.is_system_admin,
        });
      }
      await load();
    },
    [load]
  );

  const deactivate = useCallback(
    async (userId: string) => {
      await deactivateUser(userId);
      await load();
    },
    [load]
  );

  const resetPassword = useCallback((userId: string, password: string) => resetUserPassword(userId, password), []);

  return { users: filtered, loading, error, search, setSearch, counts, save, deactivate, resetPassword };
}
