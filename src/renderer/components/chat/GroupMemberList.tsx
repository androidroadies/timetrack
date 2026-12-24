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
    <div
      className="flex h-full w-64 max-w-full shrink-0 flex-col border-l"
      style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
    >
      <div
        className="flex items-center justify-between border-b px-3 py-2.5"
        style={{ borderColor: 'var(--dt-border)' }}
      >
        <span className="text-xs font-semibold text-[var(--dt-text)]">Members ({members.length})</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close members panel"
          className="dt-icon-btn h-6 w-6"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex-1 space-y-2 overflow-y-auto p-2">
        <div className="space-y-1">
          {members.map((m) => {
            const displayName = m.employee?.name ?? m.employee_id;
            const roleBadgeStyle =
              m.role === 'owner'
                ? {
                    background: 'var(--dt-accent-soft)',
                    color: 'var(--dt-accent-text)',
                  }
                : m.role === 'admin'
                  ? {
                      background: 'var(--dt-positive-bg)',
                      color: 'var(--dt-positive-text)',
                    }
                  : undefined;

            return (
              <div
                key={m.id}
                className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 transition-colors hover:bg-[var(--dt-surface-hover)]"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <EmployeeAvatar name={displayName} status={m.employee?.presence} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-[var(--dt-text)]">{displayName}</p>
                    {roleBadgeStyle ? (
                      <span
                        className="mt-0.5 inline-block rounded px-1.5 py-0.2 text-[10px] font-semibold capitalize"
                        style={roleBadgeStyle}
                      >
                        {m.role}
                      </span>
                    ) : (
                      <p className="text-[10px] capitalize text-[var(--dt-text-muted)]">{m.role}</p>
                    )}
                  </div>
                </div>
                {canManage && m.role !== 'owner' && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => onToggleAdmin?.(m.employee_id, m.role === 'admin' ? 'member' : 'admin')}
                      title={m.role === 'admin' ? 'Remove admin' : 'Make admin'}
                      aria-label={m.role === 'admin' ? `Remove admin from ${displayName}` : `Make ${displayName} admin`}
                      data-active={m.role === 'admin'}
                      className="dt-icon-btn h-6 w-6"
                    >
                      <Shield className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveMember?.(m.employee_id)}
                      title="Remove member"
                      aria-label={`Remove ${displayName} from group`}
                      className="dt-icon-btn h-6 w-6 hover:!text-rose-500"
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {canManage && candidates.length > 0 && (
          <div className="border-t pt-2" style={{ borderColor: 'var(--dt-border)' }}>
            <p className="mb-1 px-2 text-[10px] font-bold uppercase tracking-wider text-[var(--dt-text-muted)]">
              Add from Organisation
            </p>
            <div className="space-y-0.5">
              {candidates.map((emp) => (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => onAddMember?.(emp.email)}
                  aria-label={`Add ${emp.name} to group`}
                  className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-xs text-[var(--dt-text-secondary)] transition-colors hover:bg-[var(--dt-surface-hover)] hover:text-[var(--dt-text)]"
                >
                  <span className="truncate">{emp.name}</span>
                  <UserPlus className="h-3.5 w-3.5 shrink-0 text-[var(--dt-accent-text)]" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {onLeaveGroup && (
        <div className="border-t p-2" style={{ borderColor: 'var(--dt-border)' }}>
          <button
            type="button"
            onClick={onLeaveGroup}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-opacity hover:opacity-90"
            style={{
              background: 'var(--dt-danger-bg)',
              borderColor: 'var(--dt-danger-border)',
              color: 'var(--dt-danger-text)',
            }}
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Leave Group</span>
          </button>
        </div>
      )}
    </div>
  );
}
