"use client";

import { useParams } from "next/navigation";
import { useProjectMembers } from "@/hooks/useProjectMembers";
import { useConfirmDialog } from "@/hooks/useConfirmDialog";
import { AddMemberDialog } from "@/components/projects/members/AddMemberDialog";
import { MemberRow } from "@/components/projects/members/MemberRow";
import type { ProjectMember } from "@/lib/projectMembersApi";

/**
 * Project Members — who can open the project and who can manage its access.
 * Adds are by employee ID (backend resolves it to an active account);
 * role changes and removals are keyed by user_id. Backend enforces
 * owner/admin-only for every mutation — a 403 surfaces as an error here.
 */
export default function ProjectMembersPage() {
  const { projectKey } = useParams<{ projectKey: string }>();
  const { members, loading, error, busyUserId, add, updateRole, remove } =
    useProjectMembers(projectKey);
  const { confirm, dialog: confirmDialog } = useConfirmDialog();

  const handleRemove = async (member: ProjectMember) => {
    const label = member.user_name || member.employee_id || member.user_id;
    if (await confirm(`Remove ${label} from this project?`)) {
      await remove(member.user_id);
    }
  };

  return (
    <main className="flex flex-1 flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Project Members</h1>
          <p className="text-sm text-base-content/50">
            Owners manage members and settings. Members use project resources but can&apos;t change
            access.
          </p>
        </div>
        <AddMemberDialog onAdd={add} />
      </div>

      {error && (
        <div role="alert" className="alert alert-error text-sm">
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <span className="loading loading-spinner loading-lg text-primary" />
        </div>
      ) : members.length === 0 ? (
        <div className="rounded-box border border-dashed border-base-300 p-10 text-center text-sm text-base-content/50">
          No members yet — add one by employee ID.
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {members.map((member) => (
            <MemberRow
              key={member.user_id}
              member={member}
              busy={busyUserId === member.user_id}
              onChangeRole={(role) => void updateRole(member.user_id, role)}
              onRemove={() => void handleRemove(member)}
            />
          ))}
        </ul>
      )}

      {confirmDialog}
    </main>
  );
}
