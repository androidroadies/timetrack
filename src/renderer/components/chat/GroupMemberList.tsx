import { LogOut, Shield, UserMinus, UserPlus, X } from 'lucide-react';
import type { ChatConversationMember, ChatEmployee } from '@shared/chat';
import { EmployeeAvatar } from './EmployeeAvatar';

export function GroupMemberList({
  members,
  availableEmployees = [],
  canManage,
  onClose,
  onAddMember,
  onRemoveMember,
  onToggleAdmin,
  onLeaveGroup,
}: {
  members: ChatConversationMember[];
  availableEmployees?: ChatEmployee[];
  canManage: boolean;
  onClose: () => void;
  onAddMember?: (employeeEmail: string) => void;
  onRemoveMember?: (employeeId: string) => void;
  onToggleAdmin?: (employeeId: string, nextRole: 'admin' | 'member') => void;
  onLeaveGroup?: () => void;
}) {
  const memberIds = new Set(members.map((m) => m.employee_id.toLowerCase()));
  const candidates = availableEmployees.filter((e) => !memberIds.has(e.email.toLowerCase()));

  return (
    <div className="flex h-full w-64 shrink-0 flex-col border-l border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2.5">
        <span className="text-xs font-semibold text-zinc-100">Members ({members.length})</span>
        <button type="button" onClick={onClose} className="rounded p-1 text-zinc-400 hover:text-zinc-100">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-2">
        <div className="space-y-1">
          {members.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-zinc-900">
              <div className="flex min-w-0 items-center gap-2">
                <EmployeeAvatar name={m.employee?.name ?? 'User'} status={m.employee?.presence} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-zinc-100">{m.employee?.name ?? m.employee_id}</p>
                  <p className="text-[10px] capitalize text-zinc-500">{m.role}</p>
                </div>
              </div>
              {canManage && m.role !== 'owner' && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onToggleAdmin?.(m.employee_id, m.role === 'admin' ? 'member' : 'admin')}
                    title={m.role === 'admin' ? 'Remove admin' : 'Make admin'}
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-sky-400"
                  >
                    <Shield className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveMember?.(m.employee_id)}
                    title="Remove member"
                    className="rounded p-1 text-zinc-400 hover:bg-zinc-800 hover:text-rose-400"
                  >
                    <UserMinus className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {canManage && candidates.length > 0 && (
          <div className="border-t border-zinc-800 pt-2">
            <p className="mb-1 px-2 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
              Add from Organisation
            </p>
            <div className="space-y-1">
              {candidates.map((emp) => (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => onAddMember?.(emp.email)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-zinc-300 hover:bg-zinc-900"
                >
                  <span className="truncate">{emp.name}</span>
                  <UserPlus className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {onLeaveGroup && (
        <div className="border-t border-zinc-800 p-2">
          <button
            type="button"
            onClick={onLeaveGroup}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-900/60 bg-rose-950/40 px-2.5 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-950"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Leave Group</span>
          </button>
        </div>
      )}
    </div>
  );
}
