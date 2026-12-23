import { MessageSquarePlus, Search, Users } from 'lucide-react';
import type { ChatConversation, ChatEmployee } from '@shared/chat';
import { ConversationItem } from './ConversationItem';
import { EmployeeAvatar } from './EmployeeAvatar';

export function ConversationList({
  conversations,
  employees = [],
  currentUserId,
  selectedId,
  searchQuery,
  onSearchChange,
  onSelect,
  onStartDirect,
  onNewMessage,
  onCreateGroup,
}: {
  conversations: ChatConversation[];
  employees?: ChatEmployee[];
  currentUserId: string;
  selectedId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelect: (id: string) => void;
  onStartDirect?: (employeeId: string) => void;
  onNewMessage: () => void;
  onCreateGroup: () => void;
}) {
  const filtered = conversations.filter((c) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const nameMatch = (c.name ?? '').toLowerCase().includes(q);
    const memberMatch = (c.members ?? []).some(
      (m) =>
        m.employee?.name.toLowerCase().includes(q) ||
        m.employee?.email.toLowerCase().includes(q),
    );
    return nameMatch || memberMatch;
  });

  const matchingEmployees = searchQuery.trim()
    ? employees.filter((e) => {
        const q = searchQuery.toLowerCase();
        return e.name.toLowerCase().includes(q) || e.email.toLowerCase().includes(q);
      })
    : [];

  return (
    <div className="flex h-full flex-col border-r border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between gap-1.5 border-b border-zinc-800 p-2.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-zinc-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search people or groups…"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-1.5 pl-8 pr-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-sky-500 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={onNewMessage}
          title="New direct message"
          className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-white"
        >
          <MessageSquarePlus className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onCreateGroup}
          title="Create group"
          className="rounded-lg border border-zinc-800 bg-zinc-900 p-1.5 text-zinc-300 hover:bg-zinc-800 hover:text-white"
        >
          <Users className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {filtered.length === 0 && matchingEmployees.length === 0 ? (
          <p className="py-8 text-center text-xs text-zinc-500">No conversations found.</p>
        ) : (
          <>
            {filtered.map((c) => (
              <ConversationItem
                key={c.id}
                conversation={c}
                currentUserId={currentUserId}
                selected={c.id === selectedId}
                onSelect={() => onSelect(c.id)}
              />
            ))}
            {matchingEmployees.length > 0 && (
              <div className="pt-2">
                <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                  People
                </p>
                {matchingEmployees.map((emp) => (
                  <button
                    key={emp.id}
                    type="button"
                    onClick={() => onStartDirect?.(emp.id)}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-zinc-300 hover:bg-zinc-900"
                  >
                    <EmployeeAvatar name={emp.name} status={emp.presence ?? 'offline'} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-zinc-100">{emp.name}</p>
                      <p className="truncate text-[11px] text-zinc-500">{emp.email}</p>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
