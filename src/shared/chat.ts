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
  fileName: string;
  fileSize: number;
  progress: number; // 0..100
  status: 'uploading' | 'completed' | 'failed' | 'cancelled';
  error?: string;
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
