import type { ChatConversation, ChatEmployee } from '@shared/chat';
import { decodeChatText } from '@shared/chat';

export function otherMember(conversation: ChatConversation, currentUserId: string): ChatEmployee | undefined {
  if (conversation.type !== 'direct') return undefined;
  return conversation.members?.find((m) => m.employee_id !== currentUserId)?.employee;
}

export function conversationTitle(conversation: ChatConversation, currentUserId: string): string {
  if (conversation.type === 'group') return decodeChatText(conversation.name || 'Unnamed group');
  const other = otherMember(conversation, currentUserId);
  return other?.name || other?.email || 'Direct message';
}

const timeOf = (date: Date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

export function dayLabel(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((start(now) - start(date)) / 86_400_000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days > 1 && days < 7) return date.toLocaleDateString([], { weekday: 'long' });
  return date.toLocaleDateString([], {
    day: 'numeric', month: 'short', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

/** Time today, otherwise the day: enough to place a conversation or search result. */
export function shortTimestamp(iso: string): string {
  const label = dayLabel(iso);
  return label === 'Today' ? timeOf(new Date(iso)) : label;
}

export function messageTime(iso: string): string {
  return timeOf(new Date(iso));
}
