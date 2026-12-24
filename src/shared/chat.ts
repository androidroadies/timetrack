export type ChatConversationType = 'direct' | 'group';
export type ChatMemberRole = 'owner' | 'admin' | 'member';
export type ChatPresenceStatus = 'online' | 'away' | 'offline';
export type ChatNotificationPref = 'all' | 'mentions' | 'none';

export interface ChatEmployee {
  id: string;
  name: string;
  email: string;
  role: string;
  organization_id: string;
  status: string;
  presence?: ChatPresenceStatus;
  last_seen_at?: string | null;
}

export interface ChatConversation {
  id: string;
  organization_id: string;
  type: ChatConversationType;
  name: string | null;
  description: string | null;
  avatar_url: string | null;
  /** Changes whenever the group picture changes; the picture itself is fetched separately. */
  avatar_key?: string | null;
  created_by: string | null;
  archived_at: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  created_at: string;
  updated_at: string;
  unread_count?: number;
  is_muted?: boolean;
  is_pinned?: boolean;
  mark_unread?: boolean;
  my_role?: ChatMemberRole;
  my_notification_pref?: ChatNotificationPref;
  last_message_id?: string | null;
  last_message_sender_email?: string | null;
  last_message_sender_name?: string | null;
  latest_unread_message_id?: string | null;
  latest_unread_at?: string | null;
  latest_unread_sender_email?: string | null;
  latest_unread_sender_name?: string | null;
  latest_unread_preview?: string | null;
  latest_unread_mentioned_me?: boolean;
  latest_mention_message_id?: string | null;
  latest_mention_at?: string | null;
  latest_mention_sender_name?: string | null;
  latest_mention_preview?: string | null;
  members?: ChatConversationMember[];
}

export interface ChatConversationMember {
  id: string;
  conversation_id: string;
  organization_id: string;
  employee_id: string;
  role: ChatMemberRole;
  joined_at: string;
  removed_at: string | null;
  muted_until: string | null;
  pinned_at: string | null;
  last_read_at: string | null;
  mark_unread: boolean;
  notification_pref: ChatNotificationPref;
  employee?: ChatEmployee;
}

export interface ChatAttachment {
  id: string;
  message_id: string;
  conversation_id: string;
  organization_id: string;
  uploader_id: string;
  file_name: string;
  file_size: number;
  mime_type: string;
  file_ext: string;
  storage_path: string;
  thumbnail_path: string | null;
  checksum: string | null;
  created_at: string;
  signed_url?: string | null;
}

export interface ChatSharedFile extends ChatAttachment {
  uploader_name: string;
}

export interface ChatSearchResult {
  id: string;
  conversation_id: string;
  content: string;
  message_type: ChatMessage['message_type'];
  created_at: string;
  sender_id: string;
  sender_name: string;
}

export interface ChatReplyPreview {
  id: string;
  /** null when the original was deleted or is older than the reader's visible history */
  sender_name: string | null;
  preview: string | null;
}

/** Whether the organisation's chat hours allow sending right now. Reading is always possible. */
export interface ChatAvailability {
  canSend: boolean;
  reason: string | null;
}

export interface ChatReaction {
  id: string;
  message_id: string;
  organization_id: string;
  employee_id: string;
  emoji: string;
  created_at: string;
}

export interface ChatReceipt {
  id: string;
  message_id: string;
  organization_id: string;
  employee_id: string;
  delivered_at: string | null;
  read_at: string | null;
}

export interface ChatMessage {
  id: string;
  conversation_id: string;
  organization_id: string;
  sender_id: string;
  client_message_id: string;
  content: string;
  message_type: 'text' | 'file' | 'system' | 'announcement';
  reply_to_id: string | null;
  reply_to?: ChatReplyPreview | null;
  forwarded_from_id: string | null;
  mentions: string[];
  is_pinned: boolean;
  is_announcement: boolean;
  edited_at: string | null;
  deleted_at: string | null;
  created_at: string;
  sender?: ChatEmployee;
  attachments?: ChatAttachment[];
  reactions?: ChatReaction[];
  receipts?: ChatReceipt[];
  /** Only set for messages that are still on this computer and not confirmed by the server. */
  local_status?: 'sending' | 'waiting' | 'failed';
  local_error?: string;
}

export interface ChatOrgSettings {
  organization_id: string;
  chat_enabled: boolean;
  allow_group_creation: boolean;
  allow_file_sharing: boolean;
  allow_calls?: boolean;
  allow_video_calls?: boolean;
  max_file_size_bytes: number;
  allowed_file_types: string[];
  message_retention_days: number;
  allow_after_hours: boolean;
  notification_policy: 'all' | 'mentions_only' | 'disabled';
  moderation_enabled: boolean;
}

export interface ChatNotificationPreferences {
  dnd_enabled: boolean;
  show_previews: boolean;
  sound_enabled: boolean;
}

export interface ChatUploadProgressItem {
  id: string;
  conversationId: string;
  kind: 'upload' | 'download';
  fileName: string;
  fileSize: number;
  progress: number; // 0..100
  status: 'uploading' | 'completed' | 'failed' | 'cancelled';
  error?: string;
  canRetry?: boolean;
}

export interface ChatTransferProgress {
  id: string;
  percent: number;
}

export interface ChatUploadRequest {
  conversationId: string;
  clientMessageId: string;
  fileName: string;
  mimeType: string;
  caption?: string;
  purpose?: 'attachment' | 'group_avatar';
}

/** A text message that has not been confirmed by the server yet. */
export interface ChatOutboxItem {
  conversationId: string;
  clientMessageId: string;
  content: string;
  createdAt: string;
  replyTo: ChatReplyPreview | null;
  mentions: string[];
  isAnnouncement: boolean;
  /** Set when the server refused the message; it is not sent again until the user asks. */
  error?: string;
}

export const MAX_CHAT_MESSAGE_LENGTH = 4000;
const MAX_OUTBOX_ITEMS = 200;

export function sanitizeChatOutbox(value: unknown): ChatOutboxItem[] {
  if (!Array.isArray(value)) return [];
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  return value.slice(0, MAX_OUTBOX_ITEMS).flatMap((raw): ChatOutboxItem[] => {
    if (!raw || typeof raw !== 'object') return [];
    const v = raw as Record<string, unknown>;
    const reply = v.replyTo && typeof v.replyTo === 'object' ? (v.replyTo as Record<string, unknown>) : null;
    const item: ChatOutboxItem = {
      conversationId: text(v.conversationId, 64),
      clientMessageId: text(v.clientMessageId, 128),
      content: text(v.content, MAX_CHAT_MESSAGE_LENGTH * 4),
      createdAt: Number.isFinite(Date.parse(text(v.createdAt, 40))) ? text(v.createdAt, 40) : new Date().toISOString(),
      replyTo: reply && text(reply.id, 64)
        ? { id: text(reply.id, 64), sender_name: text(reply.sender_name, 200) || null, preview: text(reply.preview, 300) || null }
        : null,
      mentions: Array.isArray(v.mentions) ? v.mentions.map((m) => text(m, 320)).filter(Boolean).slice(0, 50) : [],
      isAnnouncement: v.isAnnouncement === true,
      ...(text(v.error, 300) ? { error: text(v.error, 300) } : {}),
    };
    return item.conversationId && item.clientMessageId && item.content ? [item] : [];
  });
}

export const DEFAULT_ALLOWED_FILE_EXTENSIONS = [
  'jpg', 'jpeg', 'png', 'webp',
  'pdf', 'doc', 'docx', 'txt',
  'xls', 'xlsx', 'csv',
  'ppt', 'pptx',
  'zip',
  'mp3', 'wav', 'mp4',
] as const;

export const ALLOWED_MIME_BY_EXT: Record<string, string[]> = {
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
  pdf: ['application/pdf'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  txt: ['text/plain'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  csv: ['text/csv', 'text/plain', 'application/csv'],
  ppt: ['application/vnd.ms-powerpoint'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  zip: ['application/zip', 'application/x-zip-compressed'],
  mp3: ['audio/mpeg'],
  wav: ['audio/wav', 'audio/x-wav'],
  mp4: ['video/mp4'],
};

const BLOCKED_EXECUTABLE_EXTS = new Set([
  'exe', 'bat', 'cmd', 'sh', 'ps1', 'vbs', 'js', 'msi', 'dll', 'scr', 'com', 'pif',
]);

export function sanitizeChatText(input: string): string {
  return input
    .replace(/\u0000/g, '')
    .replace(/[<>]/g, (ch) => (ch === '<' ? '&lt;' : '&gt;'))
    .trim();
}

/** Turns stored text back into what the author typed. Safe to render as text, never as HTML. */
export function decodeChatText(input: string): string {
  return input.replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Windows reports some types differently (or not at all), so the type follows the extension; the server checks the content. */
export function chatMimeType(fileName: string, reported: string): string {
  return ALLOWED_MIME_BY_EXT[extractFileExtension(fileName)]?.[0] ?? (reported || 'application/octet-stream');
}

export function buildDirectPairKey(emailA: string, emailB: string): string {
  const a = emailA.trim().toLowerCase();
  const b = emailB.trim().toLowerCase();
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function extractFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  if (idx <= 0 || idx === fileName.length - 1) return '';
  return fileName.slice(idx + 1).toLowerCase().trim();
}

export function validateChatAttachment(params: {
  fileName: string;
  fileSize: number;
  mimeType: string;
  allowedExtensions?: string[];
  maxFileSizeBytes?: number;
  magicBytes?: Uint8Array;
}): { valid: true; ext: string } | { valid: false; reason: string } {
  const ext = extractFileExtension(params.fileName);
  if (!ext || BLOCKED_EXECUTABLE_EXTS.has(ext)) {
    return { valid: false, reason: `File type ".${ext || 'unknown'}" is blocked for security.` };
  }

  const allowed = (params.allowedExtensions ?? [...DEFAULT_ALLOWED_FILE_EXTENSIONS]).map((e) =>
    e.toLowerCase().trim(),
  );
  if (!allowed.includes(ext)) {
    return { valid: false, reason: `File extension ".${ext}" is not permitted by organisation policy.` };
  }

  const maxBytes = params.maxFileSizeBytes ?? 26_214_400; // 25 MB
  if (params.fileSize <= 0 || params.fileSize > maxBytes) {
    return { valid: false, reason: `File size exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit.` };
  }

  const expectedMimes = ALLOWED_MIME_BY_EXT[ext];
  if (expectedMimes && params.mimeType && !expectedMimes.includes(params.mimeType.toLowerCase())) {
    return { valid: false, reason: `MIME type "${params.mimeType}" does not match ".${ext}".` };
  }

  // Optional magic-byte verification for common binary formats
  if (params.magicBytes && params.magicBytes.length >= 4) {
    const b = params.magicBytes;
    if (ext === 'png' && !(b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)) {
      return { valid: false, reason: 'File content does not match PNG signature.' };
    }
    if ((ext === 'jpg' || ext === 'jpeg') && !(b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) {
      return { valid: false, reason: 'File content does not match JPEG signature.' };
    }
    if (ext === 'pdf' && !(b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46)) {
      return { valid: false, reason: 'File content does not match PDF signature.' };
    }
    if (ext === 'zip' && !(b[0] === 0x50 && b[1] === 0x4b)) {
      return { valid: false, reason: 'File content does not match ZIP signature.' };
    }
  }

  return { valid: true, ext };
}

export function isSameOrganization(orgA: string | null | undefined, orgB: string | null | undefined): boolean {
  if (!orgA || !orgB) return false;
  return orgA.trim() === orgB.trim();
}

export function isDesktopChatEnabled(
  orgSettings?: { chat_enabled?: boolean } | null,
  myPermissions?: { chat_enabled?: boolean } | null,
): boolean {
  return Boolean(orgSettings?.chat_enabled) && myPermissions?.chat_enabled !== false;
}
