import { Bell, MessageSquarePlus, Search, Users, X } from 'lucide-react';
import type { ChatConversation, ChatEmployee, ChatSearchResult } from '@shared/chat';
import type { ChatCall } from '@shared/chatCalls';
import { ConversationItem } from './ConversationItem';
import { EmployeeAvatar } from './EmployeeAvatar';
import { SearchResultList, useMessageSearch, type SearchMessages } from './MessageSearch';
import { conversationTitle } from './chatFormat';

export function ConversationList({
  conversations,
  employees = [],
  activeCallsByConv = {},
  currentUserId,
  selectedId,
  searchQuery,
  loading = false,
  canCreateGroups = true,
  groupAvatars = {},
  typingByConv = {},
  searchMessages,
  onOpenResult,
  onSearchChange,
  onSelect,
  onStartDirect,
  onNewMessage,
  onCreateGroup,
  onToggleNotifications,
}: {
  conversations: ChatConversation[];
  employees?: ChatEmployee[];
  activeCallsByConv?: Record<string, ChatCall>;
  currentUserId: string;
  selectedId: string | null;
  searchQuery: string;
  loading?: boolean;
  canCreateGroups?: boolean;
  groupAvatars?: Record<string, string>;
  typingByConv?: Record<string, string[]>;
  searchMessages: SearchMessages;
  onOpenResult: (result: ChatSearchResult) => void;
  onSearchChange: (q: string) => void;
  onSelect: (id: string) => void;
  onStartDirect?: (employeeId: string) => void;
  onNewMessage: () => void;
  onCreateGroup: () => void;
  onToggleNotifications?: () => void;
}) {
  const q = searchQuery.trim().toLowerCase();
  const messageSearch = useMessageSearch(searchMessages, searchQuery);

  const filtered = conversations.filter((c) => {
    if (!q) return true;
    const nameMatch = conversationTitle(c, currentUserId).toLowerCase().includes(q);
    const memberMatch = (c.members ?? []).some(
      (m) =>
        m.employee?.name.toLowerCase().includes(q) ||
        m.employee?.email.toLowerCase().includes(q),
    );
    return nameMatch || memberMatch;
  });

  const matchingEmployees = employees.filter((e) => {
    if (!q) return true;
    return e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q);
  });

  return (
    <div
      className="flex h-full min-h-0 flex-col md:border-r"
      style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
    >
      {/* Header + Actions */}
      <div className="space-y-2 border-b p-2.5" style={{ borderColor: 'var(--dt-border)' }}>
        <div className="flex items-center justify-between gap-2 px-0.5">
          <span className="text-xs font-bold tracking-tight text-[var(--dt-text)]">Messages</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onNewMessage}
              title="New direct message"
              aria-label="New direct message"
              className="dt-icon-btn h-7 w-7 border"
              style={{ borderColor: 'var(--dt-border)' }}
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
            </button>
            {canCreateGroups && (
              <button
                type="button"
                onClick={onCreateGroup}
                title="Create group"
                aria-label="Create group"
                className="dt-icon-btn h-7 w-7 border"
                style={{ borderColor: 'var(--dt-border)' }}
              >
                <Users className="h-3.5 w-3.5" />
              </button>
            )}
            {onToggleNotifications && (
              <button
                type="button"
                onClick={onToggleNotifications}
                title="Notification settings"
                aria-label="Notification settings"
                className="dt-icon-btn h-7 w-7 border"
                style={{ borderColor: 'var(--dt-border)' }}
              >
                <Bell className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Full-width Search Bar (no truncation) */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--dt-text-muted)]"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search people, groups or messages…"
            aria-label="Search people, groups or messages"
            className="dt-input w-full py-1.5 pl-8 pr-7 text-xs"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="dt-icon-btn absolute right-1 top-1/2 h-5 w-5 -translate-y-1/2"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {loading && conversations.length === 0 && employees.length === 0 && (
          <p className="py-6 text-center text-xs text-[var(--dt-text-muted)]">Loading organisation directory…</p>
        )}

        {filtered.length > 0 && (
          <div className="space-y-0.5">
            <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--dt-text-muted)]">
              Conversations
            </p>
            {filtered.map((c) => (
              <ConversationItem
                key={c.id}
                conversation={c}
                currentUserId={currentUserId}
                selected={c.id === selectedId}
                avatarUrl={groupAvatars[c.id]}
                typingUsers={typingByConv[c.id]}
                hasActiveCall={Boolean(activeCallsByConv[c.id])}
                onSelect={() => onSelect(c.id)}
              />
            ))}
          </div>
        )}

        {matchingEmployees.length > 0 && (
          <div className={filtered.length > 0 ? 'pt-3' : ''}>
            <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--dt-text-muted)]">
              People ({matchingEmployees.length})
            </p>
            <div className="space-y-0.5">
              {matchingEmployees.map((emp) => (
                <button
                  key={emp.id}
                  type="button"
                  onClick={() => onStartDirect?.(emp.email)}
                  className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left transition-colors hover:bg-[var(--dt-surface-hover)]"
                >
                  <EmployeeAvatar name={emp.name} status={emp.presence ?? 'offline'} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-[var(--dt-text)]">{emp.name}</p>
                    <p className="truncate text-[11px] text-[var(--dt-text-muted)]">{emp.email}</p>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {messageSearch.active && (
          <div className="pt-3">
            <p className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[var(--dt-text-muted)]">Messages</p>
            <SearchResultList
              search={messageSearch}
              titleOf={(id) => {
                const conv = conversations.find((c) => c.id === id);
                return conv ? conversationTitle(conv, currentUserId) : 'Conversation';
              }}
              onOpen={onOpenResult}
            />
          </div>
        )}

        {!loading && !messageSearch.active && filtered.length === 0 && matchingEmployees.length === 0 && (
          <p className="py-8 text-center text-xs text-[var(--dt-text-muted)]">
            {q ? `No matches for "${searchQuery}".` : 'No other active employees in your organisation.'}
          </p>
        )}
      </div>
    </div>
  );
}
