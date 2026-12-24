# Shift timing in Add user, and Take a break: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Set a new employee's shift while adding them, and give employees a clear break button that records the exact break type.

**Architecture:** The admin form sends `shiftId` with the existing `save_user` request, and the server writes the shift assignment. The server hands active break types to the desktop app with its settings. The desktop sends the chosen type's ID on the break's segment, and the attendance sync records that type.

**Tech Stack:** TypeScript, React 19, Electron, Supabase Edge Functions (Deno), PostgreSQL, vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-shift-on-add-user-and-breaks-design.md`

## Global Constraints

- Desktop versions already installed must keep working against the new server.
- The server accepts a new employee without a shift. The form is what makes it required.
- New timing defaults: 60 minutes unpaid break, Monday to Saturday, 15 minutes grace, not the default shift.
- Meeting: code `meeting`, paid, 60 minutes.
- An automatic pause keeps "Paused" and "Resume".
- The working tree holds another session's uncommitted edits. Build on top, revert none of them, and commit nothing without the user's go-ahead.

## Review Focus

1. A day with over 100 segments, or two devices: an earlier break keeps its type. (Task 2)
2. A break type removed while an employee is on it or offline: the break is still recorded under it. (Task 2)
3. A break that runs past midnight: both days carry the type. (Tasks 2 and 3)
4. Saving the user fails after a new timing was created (duplicate email): retrying does not create a second shift. (Task 5)
5. The shift assignment fails after the user was inserted: no half-made user is left, so the admin can retry. (Task 1)

---

### Task 1: Server accepts a shift for a new user

**Files:** Modify `supabase/functions/admin-api/index.ts` (`save_user`). Test: `tests/shiftAndBreaks.test.ts` (create).

**Produces:** `save_user` body field `shiftId?: string | null`, used only when adding an employee.

- [ ] Write failing tests:
  - adding an employee with `shiftId` creates one `employee_shift_assignments` row with `effective_from` = today in the workspace timezone and `effective_to` null, and `users` returns that `shift_name`
  - unknown, inactive and other-organization shifts give 404, and no user is created
  - `shiftId` with role `manager`, or together with `userId`, gives 400
  - no `shiftId` still gives 200
  - when the assignment insert fails, the user row is gone and the same email can be added again
- [ ] Run `npx vitest run tests/shiftAndBreaks.test.ts`; expect failures on the assignment.
- [ ] Implement: validate the shift before inserting the user; insert the assignment right after the user and before the audit entry; on failure delete the user row, then rethrow.
- [ ] Run again; expect PASS.

### Task 2: Server records the chosen break type

**Files:** Modify `supabase/functions/admin-api/attendance.ts` (`matchDesktopBreakType`, `syncDesktopAttendance`), `supabase/functions/admin-api/index.ts` (`desktop_settings`, `desktop_sync`, organization seed). Create `supabase/migrations/202612240008_meeting_break_type.sql`. Test: `tests/shiftAndBreaks.test.ts`.

**Produces:**
- `desktop_settings` → `settings.break_types: Array<{ id: string; name: string; is_paid: boolean; max_duration_minutes: number }>`, active types ordered by name
- `desktop_sync` segment field `break_type_id?: string` (UUID, only on `paused_manual`)
- `syncDesktopAttendance` param `breakTypeIds?: Map<string, string>` keyed by hashed segment ID

- [ ] Write failing tests:
  - settings list the active types, including Meeting, and leave out removed ones
  - a segment with a custom type's ID records that type's name, paid flag and allowed minutes, whatever the note says
  - a paid Meeting of 60 minutes leaves net minutes unchanged; text-only `pause_reason: 'Meeting'` does too
  - text equal to a custom type's name matches that type
  - a later sync without that segment keeps the recorded type and still updates its end
  - a type removed after the break started is still recorded
  - a `day_rollover` break segment with an ID records the type
  - `break_type_id` on a `monitoring` segment gives 400
- [ ] Run; expect failures.
- [ ] Implement. Order for each break: chosen ID among all the organization's types, then an existing row when this sync has no reason for it, then text match among active types.
- [ ] Migration: insert Meeting for every organization that has no type named "meeting" (case-insensitive), `on conflict (organization_id, code) do nothing`.
- [ ] Run; expect PASS.

### Task 3: Desktop monitor takes breaks by type

**Files:** Modify `src/shared/supabaseDesktop.ts`, `src/shared/types.ts`, `src/shared/schemas.ts`, `src/main/storage/activityStore.ts`, `src/main/supabase/desktopMonitor.ts`, `src/preload/index.ts`, `src/main/index.ts`. Test: `tests/supabaseDesktopMonitor.test.ts`.

**Produces:**
- `type BreakTypeOption = { id: string | null; name: string; isPaid: boolean; allowedMinutes: number | null }`
- `SupabaseDesktopState.breakTypes: BreakTypeOption[]` (never empty: falls back to one `{ id: null, name: 'Break' }`)
- `SupabaseDesktopState.currentBreak: { name: string; allowedMinutes: number | null; elapsedSeconds: number } | null`
- `control(action, consent?, reason?, breakTypeId?)`
- `BREAK_TYPE_REQUIRED = 'Choose a break type.'`, replacing `PAUSE_REASON_REQUIRED`
- `TimeSegment.break_type_id?: string`

- [ ] Write failing tests:
  - pausing with an ID needs no reason, sends `break_type_id` and `pause_reason: 'Lunch Break'`; with a note, `'Lunch Break: note'`
  - an unknown ID is rejected and the employee stays checked in
  - `currentBreak` counts up during the break and is null after resume, checkout and a system pause
  - across midnight the new day's segment carries `break_type_id`, and `elapsedSeconds` keeps counting from the start
  - with no types from the server, `breakTypes` is the single "Break" choice
- [ ] Run; expect failures. Implement. Run; expect PASS.

### Task 4: Desktop screens and tray

**Files:** Create `src/renderer/components/BreakPanel.tsx` (`BreakPicker`, `BreakStatus`). Modify `src/renderer/SupabaseEmployeePage.tsx`, `src/main/tray/trayManager.ts`, `src/shared/types.ts` (`MonitorRuntimeState.breakTypes?`), `src/main/index.ts`.

**Consumes:** Task 3's state and `control`.

- [ ] "Take a break" opens the picker: one button per type with minutes and paid/unpaid, an optional note, Cancel. Choosing a type starts the break.
- [ ] On a break: name, elapsed, allowed, minutes over in the warning colour, "End break". Header label "On break".
- [ ] `isSameDesktopState` compares `breakTypes` and `currentBreak`; otherwise the timer freezes.
- [ ] Tray: "Take a break" submenu and "End break" when break types are present; "Pause" and "Resume" otherwise, because the older Google Drive mode shares this menu.
- [ ] `npm run typecheck`; expect no errors.

### Task 5: Shift timing in the Add user form

**Files:** Create `web-admin/src/attendance/shiftTiming.ts`, `web-admin/src/attendance/ShiftTimingField.tsx`. Modify `web-admin/src/main.tsx`. Test: `tests/shiftTiming.test.ts` (create).

**Produces:** `shiftHours(start, end): string`, `shiftOptionLabel(shift): string`, `shiftMinutes(start, end): number` (overnight aware), `newShiftPayload(start, end)` (throws when 60 minutes or less).

- [ ] Write failing tests: labels, `22:00`–`06:00` is 480 minutes, equal times and a 60-minute shift are rejected, the payload carries the exact defaults and is named by its hours.
- [ ] Implement the helpers and the field: required select, "New timing…" with two time inputs and a line stating the length, break and days, and a retry when shifts fail to load.
- [ ] `saveUser`: for a new timing call `save_shift` first, remember its ID for those hours, then send `shiftId`.
- [ ] Run the tests and `npx tsc -p tsconfig.admin.json`; expect PASS.

### Task 6: Check both flows

- [ ] Full test suite, both type checks and both builds, builds written outside the project.
- [ ] Drive the real admin page against the real API handler on a test database: add an employee with an existing shift, add one with a new timing, retry after a duplicate email.
- [ ] Drive the real desktop screen: take a break, watch the timer, end it, check the Breaks report.
- [ ] Review the full diff against the spec.
