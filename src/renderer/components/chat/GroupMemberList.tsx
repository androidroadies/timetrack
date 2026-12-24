import { useState, type ReactNode } from 'react';
import { Archive, ArchiveRestore, Crown, LogOut, Pencil, Shield, Trash2, UserMinus, UserPlus, Users } from 'lucide-react';
import { decodeChatText, type ChatConversation, type ChatConversationMember, type ChatEmployee } from '@shared/chat';
import { ChatDialog } from './ChatDialog';
import { EmployeeAvatar } from './EmployeeAvatar';
import { GroupAvatar } from './GroupAvatar';
import { GroupDetailsFields, usePicturePreview } from './GroupCreationModal';
import { SidePanel } from './SidePanel';

export type GroupMemberAction = 'add' | 'remove' | 'set_role' | 'transfer_owner' | 'leave';
export interface GroupPatch {
  name?: string;
  description?: string;
  archived?: boolean;
  removeAvatar?: boolean;
  deleteGroup?: boolean;
  picture?: File | null;
}

type Confirmation = { title: string; body: string; label: string; run: () => Promise<void> | void };

/** Group details: picture, description, members and everything an admin or owner can change. */
export function GroupMemberList({
  conversation,
  avatarUrl,
  availableEmployees,
  onClose,
  onManageMember,
  onUpdateGroup,
}: {
  conversation: ChatConversation;
  avatarUrl?: string;
  availableEmployees: ChatEmployee[];
  onClose: () => void;
  onManageMember: (action: GroupMemberAction, targetEmail?: string, role?: 'admin' | 'member') => Promise<void> | void;
  onUpdateGroup: (patch: GroupPatch) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<Confirmation | null>(null);
  const members = conversation.members ?? [];
  const isOwner = conversation.my_role === 'owner';
  const canManage = isOwner || conversation.my_role === 'admin';
  const archived = Boolean(conversation.archived_at);
  const name = decodeChatText(conversation.name ?? 'Group');
  const memberIds = new Set(members.map((m) => m.employee_id.toLowerCase()));
  const candidates = availableEmployees.filter((e) => !memberIds.has(e.email.toLowerCase()));
  const nameOf = (m: ChatConversationMember) => m.employee?.name ?? m.employee_id;

  const rowButton = (label: string, icon: ReactNode, onClick: () => void, active = false) => (
    <button type="button" onClick={onClick} title={label} aria-label={label} data-active={active} className="dt-icon-btn h-6 w-6">{icon}</button>
  );
  const footerButton = (label: string, icon: ReactNode, onClick: () => void, danger = false) => (
    <button type="button" onClick={onClick} className={`${danger ? 'dt-btn-danger' : 'dt-btn-secondary'} flex w-full items-center justify-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium`}>
      {icon} {label}
    </button>
  );

  return (
    <SidePanel title="Group details" onClose={onClose}>
      <div className="flex-1 space-y-3 overflow-y-auto p-2">
        <div className="flex flex-col items-center gap-1.5 px-2 pt-2 text-center">
          <GroupAvatar url={avatarUrl} size="lg" />
          <p className="max-w-full break-words text-sm font-semibold text-[var(--dt-text)]">{name}</p>
          {conversation.description && (
            <p className="max-w-full break-words text-[11px] text-[var(--dt-text-secondary)]">{decodeChatText(conversation.description)}</p>
          )}
          {canManage && !archived && (
            <button type="button" onClick={() => setEditing(true)} className="dt-btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px]">
              <Pencil className="h-3 w-3" aria-hidden="true" /> Edit group
            </button>
          )}
        </div>

        <div>
          <p className="mb-1 px-2 text-[10px] font-bold uppercase tracking-wider text-[var(--dt-text-muted)]">Members ({members.length})</p>
          {members.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-2 rounded-xl px-2 py-1.5 hover:bg-[var(--dt-surface-hover)]">
              <div className="flex min-w-0 items-center gap-2">
                <EmployeeAvatar name={nameOf(m)} status={m.employee?.presence} size="sm" />
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-[var(--dt-text)]">{nameOf(m)}</p>
                  <p className={`text-[10px] capitalize ${m.role === 'member' ? 'text-[var(--dt-text-muted)]' : 'font-semibold text-[var(--dt-accent-text)]'}`}>{m.role}</p>
                </div>
              </div>
              {canManage && !archived && m.role !== 'owner' && (
                <div className="flex shrink-0 items-center gap-0.5">
                  {isOwner && rowButton(`Make ${nameOf(m)} the owner`, <Crown className="h-3.5 w-3.5" />, () => setConfirm({
                    title: 'Transfer ownership',
                    body: `${nameOf(m)} will own "${name}". You stay in the group as an admin, and only the new owner can give ownership back.`,
                    label: 'Transfer',
                    run: () => onManageMember('transfer_owner', m.employee_id),
                  }))}
                  {rowButton(
                    m.role === 'admin' ? `Remove admin from ${nameOf(m)}` : `Make ${nameOf(m)} an admin`,
                    <Shield className="h-3.5 w-3.5" />,
                    () => void onManageMember('set_role', m.employee_id, m.role === 'admin' ? 'member' : 'admin'),
                    m.role === 'admin',
                  )}
                  {rowButton(`Remove ${nameOf(m)} from group`, <UserMinus className="h-3.5 w-3.5" />, () => setConfirm({
                    title: 'Remove member',
                    body: `${nameOf(m)} will no longer see "${name}" or its messages.`,
                    label: 'Remove',
                    run: () => onManageMember('remove', m.employee_id),
                  }))}
                </div>
              )}
            </div>
          ))}
        </div>

        {canManage && !archived && candidates.length > 0 && (
          <div className="border-t pt-2" style={{ borderColor: 'var(--dt-border)' }}>
            <p className="px-2 text-[10px] font-bold uppercase tracking-wider text-[var(--dt-text-muted)]">Add colleagues</p>
            <p className="mb-1 px-2 text-[10px] text-[var(--dt-text-muted)]">New members see messages from when they join.</p>
            {candidates.map((emp) => (
              <button
                key={emp.email}
                type="button"
                onClick={() => void onManageMember('add', emp.email)}
                aria-label={`Add ${emp.name} to group`}
                className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left text-xs text-[var(--dt-text-secondary)] hover:bg-[var(--dt-surface-hover)]"
              >
                <span className="truncate">{emp.name}</span>
                <UserPlus className="h-3.5 w-3.5 shrink-0 text-[var(--dt-accent-text)]" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="space-y-1.5 border-t p-2" style={{ borderColor: 'var(--dt-border)' }}>
        {canManage && footerButton(
          archived ? 'Restore group' : 'Archive group',
          archived ? <ArchiveRestore className="h-3.5 w-3.5" aria-hidden="true" /> : <Archive className="h-3.5 w-3.5" aria-hidden="true" />,
          () => setConfirm(archived
            ? { title: 'Restore group', body: `Members can send messages in "${name}" again.`, label: 'Restore', run: () => onUpdateGroup({ archived: false }) }
            : { title: 'Archive group', body: `Everyone can still read "${name}", but nobody can send messages until it is restored.`, label: 'Archive', run: () => onUpdateGroup({ archived: true }) }),
        )}
        {(!isOwner || members.length === 1) && footerButton('Leave group', <LogOut className="h-3.5 w-3.5" aria-hidden="true" />, () => setConfirm({
          title: 'Leave group',
          body: `You will no longer see "${name}" or its messages. A group admin can add you again.`,
          label: 'Leave',
          run: () => onManageMember('leave'),
        }), true)}
        {isOwner && footerButton('Delete group', <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />, () => setConfirm({
          title: 'Delete group',
          body: `"${name}", all its messages and all its files will be permanently deleted for everyone. This cannot be undone.`,
          label: 'Delete group',
          run: () => onUpdateGroup({ deleteGroup: true }),
        }), true)}
        {isOwner && members.length > 1 && (
          <p className="px-1 text-center text-[10px] text-[var(--dt-text-muted)]">To leave, first make someone else the owner.</p>
        )}
      </div>

      {editing && <EditGroupDialog conversation={conversation} avatarUrl={avatarUrl} onSave={onUpdateGroup} onClose={() => setEditing(false)} />}
      {confirm && (
        <ChatDialog title={confirm.title} submitLabel={confirm.label} busyLabel="Working…" danger onSubmit={confirm.run} onClose={() => setConfirm(null)}>
          <p className="leading-relaxed text-[var(--dt-text-secondary)]">{confirm.body}</p>
        </ChatDialog>
      )}
    </SidePanel>
  );
}

function EditGroupDialog({
  conversation, avatarUrl, onSave, onClose,
}: {
  conversation: ChatConversation;
  avatarUrl?: string;
  onSave: (patch: GroupPatch) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(decodeChatText(conversation.name ?? ''));
  const [description, setDescription] = useState(decodeChatText(conversation.description ?? ''));
  const [picture, setPicture] = useState<File | null>(null);
  const [removed, setRemoved] = useState(false);
  const preview = usePicturePreview(picture);
  return (
    <ChatDialog
      title="Edit group"
      icon={<Users className="h-3.5 w-3.5" aria-hidden="true" />}
      submitLabel="Save"
      submitDisabled={!name.trim()}
      onSubmit={() => onSave({
        name: name.trim(), description: description.trim(), picture,
        ...(removed && !picture ? { removeAvatar: true } : {}),
      })}
      onClose={onClose}
    >
      <GroupDetailsFields
        name={name}
        description={description}
        pictureUrl={preview ?? (removed ? null : avatarUrl ?? null)}
        onName={setName}
        onDescription={setDescription}
        onPicture={setPicture}
        onRemovePicture={() => { setPicture(null); setRemoved(true); }}
      />
    </ChatDialog>
  );
}
