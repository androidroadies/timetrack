# Internal chat: architecture

Chat runs inside the existing desktop app, `admin-api` Edge Function, Postgres database and Supabase Storage. No new service, provider or API was introduced.

## Request path

| Layer | Files | Role |
|---|---|---|
| Desktop window | `src/renderer/hooks/useDesktopChat.ts`, `src/renderer/components/chat/` | State and screens. Never holds the session token. |
| Desktop main process | `src/main/index.ts`, `src/main/supabase/desktopMonitor.ts`, `src/main/chat/transfers.ts` | Sends requests with the session, moves files, shows notifications, stores the encrypted outbox. |
| Backend | `supabase/functions/admin-api/chat.ts`, `chatFiles.ts`, `chatFileValidation.ts`, `chatCalls.ts` | The only place that decides access. |
| Cleanup | `supabase/functions/retention-cleanup/index.ts` | Hourly retention and removal of abandoned uploads. |
| Admin site | `web-admin/src/communication/AdminCommunicationPage.tsx` | Policy, permissions, groups, files, reports. |

Employees use the `desktop_chat` action and administrators use `admin_chat`. An administrator account cannot sign in to the desktop app, so administrators are not offered as chat recipients.

## Organisation isolation

- The organisation comes from the signed-in session, never from the desktop request. For `admin_chat`, only a super admin may name another organisation.
- Every conversation, message, attachment, upload and report row carries `organization_id`, and every query filters on it.
- Conversation operations also check membership. Search, shared files, forwarding, pins and downloads repeat both checks.
- The chat tables have row level security on and no access for the `anon` and `authenticated` roles. Only the backend's service role reaches them.
- Suspending an account or switching off its chat access takes effect on its next request.

## Data

| Table | Contents |
|---|---|
| `chat_conversations`, `chat_conversation_members` | Direct chats and groups, roles, mute, pin, `joined_at` |
| `chat_messages` | Messages. Unique per conversation, sender and `client_message_id`, so a retry never creates a second message. |
| `chat_message_receipts`, `chat_message_reactions` | Delivered and read confirmations, reactions |
| `chat_message_attachments` | File details. The files are in the private `chat-attachments` bucket, separate from monitoring screenshots. |
| `chat_pending_uploads` | Uploads allowed but not yet verified. They expire after two hours. |
| `chat_reported_messages` | Reports, with a copy of the text only if message review was on when the report was made |
| `chat_org_settings`, `chat_employee_permissions`, `chat_user_presence` | Policy, permissions, presence |
| `chat_audit_events` | Who changed or viewed what. Never message text. |

Migration `202612240009_chat_uploads_retention_moderation.sql` only adds: one table, two columns, one function and indexes. **It must be applied before the functions are deployed.** The deploy workflow does it in that order.

## Group history rule

- A new member sees messages from the moment they join. The group owner sees everything.
- A removed member loses all access, including to earlier messages. If added again, they see messages from the new join time.
- When ownership is transferred, the new owner sees the full history.

## Sending, receipts and going offline

1. The message appears at once and is saved to an outbox, encrypted with the operating system's key store, one per account.
2. It is sent in order. Connection problems, rate limits and server errors are retried. A refusal by policy shows as failed with a retry button.
3. After a restart, waiting messages are sent. Signing out discards them.
4. *Delivered* is recorded when the recipient's app confirms it received the message. *Read* is recorded only while the conversation is open in a focused window.

## Updates by polling

| Situation | List and unread counts | Open conversation |
|---|---|---|
| Chat tab, window in use | 3.5 s | 2.5 s |
| Other tab | 5 s | – |
| Window in background or tray | 8 s | 15 s, or at once when the list shows a new message |

Supabase Realtime was not added. The app uses its own sessions, not Supabase Auth, so Realtime would need short-lived signed tokens, access policies on private channels and a signing secret. If instant delivery is needed, the compatible route is for `admin-api` to issue a five-minute token per employee and to broadcast only "conversation changed" signals, with content still loaded through `admin-api`. That needs separate approval.

## Files

1. `create_upload` checks access, policy, extension, size and rate, and returns an upload address for one path.
2. The desktop app uploads straight to private storage, with progress, cancel and up to three attempts.
3. `complete_upload` checks the stored file: real size, content signature against extension and type, executables, and for ZIP and Office files the names inside. Only then is the message created. A refused file is deleted.
4. Downloads ask for a new link after the save dialog and write to a temporary file first. Links last one hour. A link issued before someone loses access therefore works until it expires.

Defaults are 25 MB per file, adjustable from 1 to 100 MB per organisation. The Supabase project's own upload limit also applies and may be lower. Files are not scanned for viruses.

Limits: 40 messages and 30 uploads per minute per person, plus limits on the heavier operations (`OPS_PER_MINUTE` in `chat.ts`).

## Administrators and privacy

- Administrators see counts, group names, file names, uploader names and an audit log. They cannot open conversations or files.
- "Let administrators read reported messages" is off by default. While on, the app tells employees, and administrators can open the text of messages reported from then on. Each view is written to the audit log before the text is returned.
- The admin panel's chat hours setting uses the organisation's working days and hours. Outside them chat is read-only. Attendance and tracking do not use chat state.

## Retention

The hourly cleanup permanently deletes chat messages and their files once they are older than the organisation's setting (365 days by default). Messages with an open report are kept until the report is reviewed.

## Adding an operation

Add it in `chat.ts` after the session check, get the conversation through the shared membership check, filter by `organization_id`, and add a two-organisation case to `tests/chatOrganisationSystem.test.ts`.
