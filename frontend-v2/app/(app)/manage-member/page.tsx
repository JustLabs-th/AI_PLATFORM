"use client";

import { useState } from "react";
import { KeyRound, Pencil, Plus, Trash2, UserRound, Users, ShieldCheck } from "lucide-react";
import { AdminGuard } from "@/components/auth/AdminGuard";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { MemberDialog } from "@/components/admin/members/MemberDialog";
import { ResetPasswordDialog } from "@/components/admin/members/ResetPasswordDialog";
import { DeactivateMemberDialog } from "@/components/admin/members/DeactivateMemberDialog";
import { useMembers } from "@/hooks/useMembers";
import type { AiUser } from "@/lib/aiAuth";

function initials(name: string): string {
  return name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export default function ManageMemberPage() {
  const { users, loading, error, search, setSearch, counts, save, deactivate, resetPassword } = useMembers();
  const [editing, setEditing] = useState<{ mode: "add" | "edit"; user: AiUser | null } | null>(null);
  const [resetting, setResetting] = useState<AiUser | null>(null);
  const [deactivating, setDeactivating] = useState<AiUser | null>(null);

  const columns: DataTableColumn<AiUser>[] = [
    {
      key: "employee",
      header: "Employee",
      render: (user) => (
        <div className="flex items-center gap-2.5">
          <div className="avatar avatar-placeholder">
            <div
              className={`w-8 rounded-full text-xs font-semibold ${
                user.is_system_admin ? "bg-error/15 text-error" : "bg-primary/15 text-primary"
              }`}
            >
              <span>{initials(user.name)}</span>
            </div>
          </div>
          <span className="font-medium">{user.name}</span>
        </div>
      ),
    },
    {
      key: "employee_id",
      header: "Employee ID",
      className: "font-mono text-xs text-base-content/60",
      render: (user) => user.employee_id,
    },
    {
      key: "role",
      header: "Role",
      render: (user) => (
        <span className={`badge badge-sm ${user.is_system_admin ? "badge-error" : "badge-primary"} badge-outline`}>
          {user.is_system_admin ? "Superadmin" : "User"}
        </span>
      ),
    },
    {
      key: "actions",
      header: "Actions",
      className: "text-center",
      render: (user) => (
        <div className="flex justify-center gap-1">
          <button
            type="button"
            aria-label={`Edit ${user.name}`}
            onClick={() => setEditing({ mode: "edit", user })}
            className="btn btn-ghost btn-square btn-xs"
          >
            <Pencil size={13} />
          </button>
          <button
            type="button"
            aria-label={`Reset password for ${user.name}`}
            onClick={() => setResetting(user)}
            className="btn btn-ghost btn-square btn-xs"
          >
            <KeyRound size={13} />
          </button>
          <button
            type="button"
            aria-label={`Deactivate ${user.name}`}
            onClick={() => setDeactivating(user)}
            className="btn btn-ghost btn-square btn-xs text-error"
          >
            <Trash2 size={13} />
          </button>
        </div>
      ),
    },
  ];

  return (
    <AdminGuard>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4 overflow-y-auto p-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <h1 className="text-lg font-semibold">Manage Member</h1>
            <p className="text-sm text-base-content/60">
              View, add, and manage access for members in this workspace.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEditing({ mode: "add", user: null })}
            className="btn btn-primary btn-sm"
          >
            <Plus size={14} /> Add Member
          </button>
        </div>

        <div className="stats stats-vertical sm:stats-horizontal border border-base-300 bg-base-100">
          <div className="stat">
            <div className="stat-figure text-primary">
              <Users size={20} />
            </div>
            <div className="stat-title">Total members</div>
            <div className="stat-value">{counts.total}</div>
          </div>
          <div className="stat">
            <div className="stat-figure text-error">
              <ShieldCheck size={20} />
            </div>
            <div className="stat-title">Superadmins</div>
            <div className="stat-value">{counts.admins}</div>
          </div>
          <div className="stat">
            <div className="stat-figure text-base-content/50">
              <UserRound size={20} />
            </div>
            <div className="stat-title">Users</div>
            <div className="stat-value">{counts.users}</div>
          </div>
        </div>

        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by name or employee ID..."
          className="input w-full"
        />

        {error && (
          <div role="alert" className="alert alert-error">
            <span className="text-sm">{error}</span>
          </div>
        )}

        <DataTable
          columns={columns}
          rows={users}
          rowKey={(u) => u.id}
          loading={loading}
          emptyMessage="No members match your search."
        />

        <MemberDialog
          open={editing !== null}
          user={editing?.user ?? null}
          onClose={() => setEditing(null)}
          onSave={save}
        />
        <ResetPasswordDialog
          open={resetting !== null}
          user={resetting}
          onClose={() => setResetting(null)}
          onReset={resetPassword}
        />
        <DeactivateMemberDialog
          open={deactivating !== null}
          user={deactivating}
          onClose={() => setDeactivating(null)}
          onDeactivate={deactivate}
        />
      </main>
    </AdminGuard>
  );
}
