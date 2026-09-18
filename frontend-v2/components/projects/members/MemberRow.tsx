"use client";

import { Trash2 } from "lucide-react";
import type { ProjectMember, ProjectRole } from "@/lib/projectMembersApi";

interface MemberRowProps {
 member: ProjectMember;
 busy: boolean;
 onChangeRole: (role: ProjectRole) => void;
 onRemove: () => void;
}

function initials(name?: string): string {
 const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
 if (parts.length === 0) return "?";
 return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

export function MemberRow({ member, busy, onChangeRole, onRemove }: MemberRowProps) {
 return (
 <li className="flex items-center gap-3 rounded-box border border-base-300 bg-base-100 px-4 py-3">
 <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-base-200 text-xs font-semibold text-base-content/60">
 {initials(member.user_name)}
 </span>

 <div className="min-w-0 flex-1">
 <p className="truncate text-sm font-medium">{member.user_name || "Unknown user"}</p>
 <p className="truncate font-mono text-xs text-base-content/45">
 {member.employee_id || "—"}
 </p>
 </div>

 <span
 className={`badge badge-sm shrink-0 ${
 member.role === "owner"? "badge-primary" : "badge-ghost"
 }`}
 >
 {member.role === "owner"? "Owner" : "Member"}
 </span>

 <select
 className="select select-sm w-28 shrink-0"
 value={member.role}
 disabled={busy}
 onChange={(e) => onChangeRole(e.target.value as ProjectRole)}
 >
 <option value="owner">Owner</option>
 <option value="member">Member</option>
 </select>

 <button
 type="button"
 onClick={onRemove}
 disabled={busy}
 aria-label={`Remove ${member.user_name || member.employee_id || "member"}`}
 className="btn btn-ghost btn-square btn-xs shrink-0 text-base-content/40 hover:text-error"
 >
 <Trash2 size={14} />
 </button>
 </li>
 );
}
