import { MessageSquarePlus, Search, Users } from 'lucide-react';
import type { ChatConversation } from '@shared/chat';
import { ConversationItem } from './ConversationItem';

export function ConversationList({
  conversations,
  currentUserId,
  selectedId,
  searchQuery,
  onSearchChange,
  onSelect,
  onNewMessage,
  onCreateGroup,
}: {
  conversations: ChatConversation[];
  currentUserId: string;
  selectedId: string | null;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelect: (id: string) => void;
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
        {filtered.length === 0 ? (
          <p className="py-8 text-center text-xs text-zinc-500">No conversations found.</p>
        ) : (
          filtered.map((c) => (
            <ConversationItem
              key={c.id}
              conversation={c}
              currentUserId={currentUserId}
              selected={c.id === selectedId}
              onSelect={() => onSelect(c.id)}
            />
          ))
        )}
      </div>
    </div>
  );
}
