"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import type { AiUser } from "@/lib/aiAuth";
import { MIN_PASSWORD_LENGTH, isPasswordLongEnough } from "@/lib/usersApi";

interface MemberDialogProps {
  /** null when adding a new member. */
  user: AiUser | null;
  open: boolean;
  onClose: () => void;
  onSave: (input: { userId?: string; employee_id: string; name: string; password: string; is_system_admin: boolean }) => Promise<void>;
}

/**
 * Add/edit form for one member. `employee_id` and password are immutable
 * after creation (the update API only accepts name/role — see
 * `lib/usersApi.ts`), so both fields lock once `user` is non-null.
 */
export function MemberDialog({ user, open, onClose, onSave }: MemberDialogProps) {
  const [employeeId, setEmployeeId] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    Promise.resolve().then(() => {
      setEmployeeId(user?.employee_id ?? "");
      setName(user?.name ?? "");
      setPassword("");
      setShowPassword(false);
      setIsAdmin(user?.is_system_admin ?? false);
      setError(null);
    });
  }, [open, user]);

  const valid = employeeId.trim() && name.trim() && (user || isPasswordLongEnough(password));

  const submit = async () => {
    if (!valid) return;
    setSaving(true);
    setError(null);
    try {
      await onSave({
        userId: user?.id,
        employee_id: employeeId.trim(),
        name: name.trim(),
        password,
        is_system_admin: isAdmin,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save member.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={user ? "Edit Member" : "Add New Member"}
      description={user ? "Update this member's name and role below." : "Fill in the details to create a new account."}
      actions={
        <>
          <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={!valid || saving}
            className="btn btn-primary btn-sm"
          >
            {saving && <span className="loading loading-spinner loading-xs" />}
            Save
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <label className="input w-full">
          <span className="label">Employee ID</span>
          <input
            type="text"
            required
            disabled={!!user}
            value={employeeId}
            onChange={(e) => setEmployeeId(e.target.value)}
            className="font-mono"
          />
        </label>
        {user && <p className="-mt-2 text-xs text-base-content/50">Employee ID can&apos;t be changed.</p>}

        <label className="input w-full">
          <span className="label">Full name</span>
          <input type="text" required value={name} onChange={(e) => setName(e.target.value)} />
        </label>

        {!user && (
          <>
            <label className="input w-full">
              <span className="label">Password</span>
              <input
                type={showPassword ? "text" : "password"}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="text-base-content/50 hover:text-base-content"
              >
                {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </label>
            <p className="-mt-2 text-xs text-base-content/50">At least {MIN_PASSWORD_LENGTH} characters.</p>
          </>
        )}

        <fieldset className="fieldset">
          <legend className="fieldset-legend">Role</legend>
          <select
            value={isAdmin ? "admin" : "user"}
            onChange={(e) => setIsAdmin(e.target.value === "admin")}
            className="select w-full"
          >
            <option value="user">User</option>
            <option value="admin">Superadmin</option>
          </select>
        </fieldset>

        {error && <p className="text-sm text-error">{error}</p>}
      </div>
    </Dialog>
  );
}
