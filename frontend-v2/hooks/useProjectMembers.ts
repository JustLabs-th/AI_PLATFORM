"use client";

import { useCallback, useEffect, useState } from "react";
import {
  addMember,
  listMembers,
  removeMember,
  updateMemberRole,
  type ProjectMember,
  type ProjectRole,
} from "@/lib/projectMembersApi";

export function useProjectMembers(projectKey: string) {
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setMembers(await listMembers(projectKey));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load project members.");
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  useEffect(() => {
    Promise.resolve().then(() => void refresh());
  }, [refresh]);

  const add = useCallback(
    async (input: { employeeId: string; role: ProjectRole }) => {
      await addMember(projectKey, input);
      await refresh();
    },
    [projectKey, refresh]
  );

  const updateRole = useCallback(
    async (userId: string, role: ProjectRole) => {
      setBusyUserId(userId);
      try {
        await updateMemberRole(projectKey, userId, role);
        await refresh();
      } finally {
        setBusyUserId(null);
      }
    },
    [projectKey, refresh]
  );

  const remove = useCallback(
    async (userId: string) => {
      setBusyUserId(userId);
      try {
        await removeMember(projectKey, userId);
        await refresh();
      } finally {
        setBusyUserId(null);
      }
    },
    [projectKey, refresh]
  );

  return { members, loading, error, busyUserId, refresh, add, updateRole, remove };
}
