import { Shield, UserMinus, X } from 'lucide-react';
import type { ChatConversationMember } from '@shared/chat';
import { EmployeeAvatar } from './EmployeeAvatar';

export function GroupMemberList({
  members,
  canManage,
  onClose,
  onRemoveMember,
  onToggleAdmin,
}: {
  members: ChatConversationMember[];
  canManage: boolean;
  onClose: () => void;
  onRemoveMember?: (employeeId: string) => void;
  onToggleAdmin?: (employeeId: string, nextRole: 'admin' | 'member') => void;
}) {
  return (
    <div className="flex h-full w-64 flex-col border-l border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2.5">
        <span className="text-xs font-semibold text-zinc-100">Members ({members.length})</span>
        <button type="button" onClick={onClose} className="rounded p-1 text-zinc-400 hover:text-zinc-100">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {members.map((m) => (
          <div key={m.id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-zinc-900">
            <div className="flex min-w-0 items-center gap-2">
              <EmployeeAvatar name={m.employee?.name ?? 'User'} status={m.employee?.presence} size="sm" />
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-zinc-100">{m.employee?.name ?? 'Employee'}</p>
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
    </div>
  );
}
