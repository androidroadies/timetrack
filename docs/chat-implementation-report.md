# Internal chat: implementation report (24 December 2026)

Design and data model: [chat-architecture.md](chat-architecture.md). Screenshots: [chat-screenshots](chat-screenshots/) (`00-before-*` is the previous version). All names in them are test data.

## Test results

| Check | Result |
|---|---|
| Unit and integration tests (`npm test`) | 222 of 222 passed, 36 files. 189 existed before. |
| Type checks | Clean |
| Backend against a real Postgres with every migration applied | 15 of 15 passed |
| Desktop app on Windows, several accounts at once, two organisations | 20 of 20 scenarios passed, run in four groups |
| Admin site in Microsoft Edge | 6 of 6 passed |
| Previous desktop version against the new backend | Messages and uploads work |
| Tracking while chatting | Timer, screenshots and breaks unaffected |

The desktop and admin runs used a local test server with the real backend code, not the live Supabase project.

## Security results

Refused as intended: reading, searching or downloading from another organisation, an administrator opening another organisation's data, database access without the backend, blocked file types, files whose content does not match their name, history from before joining a group, and any access after suspension. Unsent messages are encrypted on disk. Notifications contain no message text when previews are off.

## Problems found by running the app, now fixed

- Upload errors disappeared after a few seconds, before they could be read.
- New messages did not appear in an open conversation while another window was in use.
- Admin pages in the Communication section showed old data when switching between them.
- A window resize requested while the app was minimised was lost.

## Behaviour changes to know before release

- **Retention now deletes.** Messages and files older than the organisation's setting (365 days by default) are permanently removed by the hourly cleanup.
- "Allow chat outside working hours" is now enforced when switched off.
- The Communication menu, hidden earlier on request, is visible to admins again.
- Administrators are no longer listed as chat recipients, because they cannot sign in to the desktop app.

## Limitations

- Updates use polling: about 3 seconds in use, up to 8 in the background. Typing indicators can be missed in a background window.
- An edit or deletion of a message older than the latest 50 shows only after reopening the conversation.
- A file link issued before someone loses access works for up to one hour.
- Files are not scanned for viruses.
- The Supabase project's upload limit may be lower than the 100 MB the admin site allows.
- Signing out discards messages that have not been sent.

## Not verified

- macOS, installed builds and the automatic updater. The updater code was not changed.
- The live Supabase project. Nothing has been deployed.
- Two devices signed in to the same account.
- In the very first desktop run one window crashed. The cause was not found. It did not happen again in later runs, including one under the same conditions, and memory use stayed level.
