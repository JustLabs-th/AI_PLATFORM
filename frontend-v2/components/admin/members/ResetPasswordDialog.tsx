"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import type { AiUser } from "@/lib/aiAuth";
import { MIN_PASSWORD_LENGTH, isPasswordLongEnough } from "@/lib/usersApi";

interface ResetPasswordDialogProps {
  user: AiUser | null;
  open: boolean;
  onClose: () => void;
  onReset: (userId: string, password: string) => Promise<void>;
}

export function ResetPasswordDialog({ user, open, onClose, onReset }: ResetPasswordDialogProps) {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!open) return;
    Promise.resolve().then(() => {
      setPassword("");
      setShowPassword(false);
      setError(null);
      setDone(false);
    });
  }, [open]);

  const submit = async () => {
    if (!user || !isPasswordLongEnough(password)) return;
    setSaving(true);
    setError(null);
    try {
      await onReset(user.id, password);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset password.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Reset Password"
      description={`Set a new password for ${user?.name}.`}
      actions={
        done ? (
          <button type="button" onClick={onClose} className="btn btn-primary btn-sm">
            Done
          </button>
        ) : (
          <>
            <button type="button" onClick={onClose} className="btn btn-ghost btn-sm">
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={!isPasswordLongEnough(password) || saving}
              className="btn btn-primary btn-sm"
            >
              {saving && <span className="loading loading-spinner loading-xs" />}
              Reset
            </button>
          </>
        )
      }
    >
      {done ? (
        <div role="alert" className="alert alert-success">
          <span className="text-sm">Password reset successfully.</span>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <label className="input w-full">
            <span className="label">New password</span>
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
          {error && <p className="text-sm text-error">{error}</p>}
        </div>
      )}
    </Dialog>
  );
}
