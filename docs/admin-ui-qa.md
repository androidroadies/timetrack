# TimeTrack admin UI QA

## Scope and readiness

**Readiness gate open.** This pass used TimeTrack at `http://localhost:5174/` with browser fixtures and a separate Supabase instance on loopback. Coverage includes navigation, layout containment, report states, selected keyboard and session behaviour, and persisted employee workflows. Complete production acceptance and a full WCAG 2.2 AA assessment remain open.

Source discovery found 21 admin navigation IDs, including the Reports parent, which doubles as an alias of Working Hours. The 20 admin destinations are Overview, Employees, Work Schedule, Attendance, Breaks, Leaves, Devices, Timeline, Gallery, Alerts, Daily Attendance, Monthly Attendance, Check-In / Check-Out, Working Hours, Break Report, Leave Report, Overtime Report, Employee Audit, Attendance Policy, and Settings. Login, organisation signup and the Super Admin landing screen bring the smoke inventory to 23 screens. The checked-in admin HTML is a deployment entry point for the generated bundle.

The browser suite uses 1920 × 1080, 1440 × 900, 1366 × 768, 1280 × 720, 1024 × 768, 768 × 1024, 390 × 844, and 375 × 667, with both theme preferences. It discovers destinations from the rendered workspace sidebar and checks route selection and document width. The focused scenarios cover selected report, theme, login and organisation flows.

## Issue register

| ID | Severity | Route | Reproduction | Expected | Observed before fix | Resolution |
| --- | --- | --- | --- | --- | --- | --- |
| QA-01 | P1 | All workspace sections | Select a report, then refresh or paste the URL into another signed-in tab. | The URL identifies the section and refresh restores it. | Sections used in-memory state and all shared the same URL. | Hash destinations use the shared navigation IDs. The suite checks direct Overtime navigation and reload. |
| QA-02 | P1 | Check-In / Check-Out | Select its Reports submenu item. | Display attendance check-in and check-out timestamps. | The selection loaded the monthly calendar dataset. | Uses daily attendance rows and visible time columns. |
| QA-03 | P1 | Overtime Report | Select the report with employees who have and lack overtime. | Show rows with recorded overtime. | The report opened unfiltered daily attendance. | The report now filters rows and exports to recorded overtime. |
| QA-04 | P1 | Leave Report | Select the Leave Report submenu item. | Open the reporting view. | The module opened leave requests. | Selects the shared module's report tab on entry. |
| QA-05 | P1 | Attendance and attendance reports | Compare a known timestamp in an organisation outside India against its local time. | Display times in the configured organisation timezone. | Clock times were hardcoded to Asia/Kolkata and date controls defaulted to UTC or the browser's local timezone. | Display, export and initial report dates use the organisation timezone from dashboard settings. |
| QA-06 | P2 | Shared dialogs, including Attendance correction | Open a dialog by keyboard, Tab, then press Escape. | Focus enters and stays within the dialog, then returns to its opener. | The generic overlay did not manage focus or disable interaction with the background. | Shared Modal uses a native modal dialog and restores the opener's focus. Custom overlays remain unverified. |
| QA-07 | P2 | Workspace navigation on mobile | Close the mobile navigation, then Tab through the page. Reopen after using a collapsed sidebar on desktop. | Closed items leave the keyboard order and reopened items retain their labels. | The off-screen drawer remained focusable. The persisted collapsed class could hide mobile item labels. | Closed mobile drawer uses hidden visibility and open mobile drawer suppresses collapsed styling. |
| QA-08 | P1 | Monthly Attendance | Open a month with absent employees, approved leave, a weekly off and a missing check-out. | Each day shows its corresponding status and the legend explains all codes. | Several recorded statuses showed as missing check-out. The grid ignored leave and weekly-off data and omitted Half Day from the legend. | Uses calendar records, holidays, working days and approved leave. Calendar pages show up to 20 employees, with a sticky employee column and a scrollable 31-day grid. |
| QA-09 | P2 | Attendance, Daily Attendance and Check-In / Check-Out | On page 2 of a 26-row report, filter down to one match. | Return to the first page and show the matching row. | The stale page number hid matching results and pagination controls. | Uses the shared paginated table state, with a clear empty result. |
| QA-10 | P1 | Attendance modules within Super Admin | Open a second organisation in Super Admin and navigate to Attendance. Inspect the local fixture request. | Attendance actions use the selected organisation's ID. | Attendance pages passed the account's original organisation ID. | Attendance, schedule, break, leave and policy views use the selected context. The automated test checks the outgoing attendance request. |
| QA-11 | P2 | Attendance correction | Open correction, submit a spaces-only reason, then submit a valid reason on a slow network. | Provide an actionable error by the form and prevent a second submission while saving. | Validation was delegated to the server, errors appeared behind the dialog and the form could be submitted again. | Trims and validates the reason, shows errors inside the dialog, and disables changes while saving. |
| QA-12 | P2 | Attendance reports | Load a report on a slow connection, change the report date and let the earlier request finish. | Show loading or a recoverable error and present rows for the current selection. | A prior response could override the current selection. Loading and empty results both appeared as a blank table. | Ignores superseded responses and uses shared loading and empty states. |
| QA-13 | P3 | Sidebar destinations and Monthly Attendance | Open a report on mobile and compare its heading to the sidebar label. Scroll across a populated calendar. | Show the sidebar label in the page heading and keep names readable while scrolling. | The heading showed the internal route string. Global column-header styling and truncation made employee names hard to distinguish. | Derives the title from shared navigation and allows employee names to wrap in the sticky column. |
| QA-14 | P0 | Employee attendance and breaks | Sign in as a local test employee using the desktop session endpoint, then check in. | The attendance handler authenticates the employee and records their check-in. | The outer admin-only gate returned 403 before the request reached the attendance handler. | Attendance actions now reach their own role checks before the admin-only gate. |

The issue register contains one P0, seven P1, five P2 and one P3.

## Outstanding acceptance coverage

- Fixtures cover an expired stored session and the selected organisation request payload. The isolated backend covers signup, login, logout, two organisations, normal employee visibility across those organisations, and denial of the admin dashboard and attendance report to an employee. A complete role, permission and tenant-isolation matrix remains open.
- The isolated backend exercised employee creation and editing, shift assignment, check-in and check-out, break start and end, and approval of an employee leave request. The fixture suite validates the correction payload and filtered CSV contents. Employee deletion, all break timer states in the desktop UI, Excel fidelity and PDF printing remain open.
- The calendar scenario covers 26 employees, pagination, a 31-day month, distinct attendance codes and mobile scrolling. Wider dataset profiling, long-name cases outside the calendar and screenshot-diff baselines remain open.
- Super Admin organisation management and audit, nested views, live screen, drawer and lightbox interactions need dedicated scenario coverage. Safari requires a macOS or iOS testing environment. Playwright WebKit coverage represents its engine.
- Screen-reader checks, contrast measurements, touch-target measurements, full keyboard traversal, and performance profiling remain open.
- No components were removed. The shared Modal was improved and the existing report and leave modules were reused. A full component and CSS deduplication pass remains open.

## Verification and changed files

The fixture matrix covered 23 screens on all eight viewports in light and dark modes. Each browser run included 368 screen checks and 11 focused scenarios. Final retests covered the same screens at 375 × 667 in dark mode and 1440 × 900 in light mode, together with the focused scenarios. The browser logs contain no unexpected HTTP failures, missing fixture actions, or console errors in the recorded passes.

| Browser | Full matrix passed | Final retest passed |
| --- | ---: | ---: |
| Google Chrome | 379/379 | 57/57 |
| Microsoft Edge | 379/379 | 57/57 |
| Mozilla Firefox engine via Playwright | 379/379 | 57/57 |
| WebKit via Playwright | 379/379 | 57/57 |
| Apple Safari | Untested | Untested |

- Full matrix logs. [Chrome](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/chrome/results.json), [Edge](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/msedge/results.json), [Firefox](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/firefox/results.json), [WebKit](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/webkit/results.json).
- Final browser retest logs. [Chrome](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/retest-chrome/results.json), [Edge](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/retest-msedge/results.json), [Firefox](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/retest-firefox/results.json), [WebKit](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/retest-webkit/results.json).
- Monthly Attendance screenshots. [Before at 375 × 667](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/before/375-dark-Monthly-Attendance.png), [after at 375 × 667 with populated data](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/retest-chrome/375-dark-Monthly-Attendance-populated.png).
- Overview screenshots. [Before at 1440 × 900](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/before/1440-light-Overview.png), [after at 1440 × 900](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/retest-chrome/1440-light-Overview.png).

The full matrix passed 1,516 checks, and the final focused browser runs passed 228. The isolated Supabase run passed 10 persisted workflows, including policy changes, 403 responses for admin actions using an employee session, and visibility from two separate organisations. The initial persisted run reproduced the check-in failure listed in QA-14. [Local Supabase results](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/local-integration-verified.json).

The repository has no lint script. Desktop type checking and production build passed. Admin type checking and production build passed. Vitest passed 64 tests across 18 files on the final standalone run. A concurrent run competing with four browser suites showed seven desktop-test failures, including timeout errors. The standalone rerun cleared those failures.

Changes authored for this audit are in `web-admin/src/main.tsx`, `web-admin/src/attendance/AttendanceReportsPage.tsx`, `web-admin/src/components/Modal.tsx`, `web-admin/src/components/sidebar/Sidebar.tsx`, `web-admin/src/style.css`, `supabase/functions/admin-api/index.ts`, `scripts/admin-ui-qa.mjs`, `scripts/admin-ui-integration-qa.mjs`, and this report. The worktree contained separate desktop, alerts, shared component and backend attendance changes.

Run `npm run dev:admin` and then `node scripts/admin-ui-qa.mjs` with Playwright installed. Set `QA_CHANNEL` to `chrome`, `msedge`, `firefox` or `webkit`, and `QA_QUICK=1` for the small matrix. `QA_PLAYWRIGHT` optionally points to a Playwright module URL, and `QA_OUTPUT` selects the artifact directory. Each run writes individual case outcomes, console errors, and unconfigured API actions to `results.json`.

For persisted tests, start a dedicated local Supabase stack with this repository's migrations and Edge Function. Set `QA_LOCAL_KEY` to that stack's local publishable key and run `node scripts/admin-ui-integration-qa.mjs` while TimeTrack listens on port 5174. The runner forwards application API calls to port 54321 and creates new synthetic test organisations each time. Set `QA_INTEGRATION_OUT` to choose the result file.

## Shared UI follow-up

The follow-up replaced the attendance modules' separate slate palette with the shared panel, form control, toolbar, table and status styles. Break and leave reports, shift assignments and holidays now use shared empty states. Attendance Policy, leave, break and shift forms use labelled controls. The activity report and Super Admin use the shared statistic cards.

Super Admin organisation forms and confirmations now use the shared modal layout and keyboard dismissal. Validation feedback stays inside the active dialog. The browser suite checks shared form control dimensions and focus restoration after closing the organisation dialog.

- Break Report on mobile. [Before](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/shared-ui-before/375-dark-Break-Report.png), [after](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/shared-ui-final-msedge/375-dark-Break-Report.png).
- Super Admin organisation dialog. [Screenshot](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/shared-ui-final-msedge/1440-dark-Create-Organization-dialog.png).

## Mobile follow-up

The mobile suite covers all 23 screens at 390 × 844, 375 × 667 and 320 × 568 in light and dark mode. Before the fixes, the Timeline toolbar widened the document to 327 px at 320 px in both themes. The updated toolbar fits the viewport while the hour matrix scrolls within its own container.

The phone header now groups platform links under Desktop apps. Gallery uses the shared search input and theme colors in its employee picker. Shift cards use tighter spacing, summary values align within their rows, and the navigation drawer and dialogs fit the available phone viewport height. The attendance policy form waits for the saved values to load before accepting edits. The mobile integration run uses 375 × 667 against the isolated Supabase instance.

- Gallery at 375 px. [Before](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/mobile-before/375-dark-Gallery.png), [after](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/mobile-final-chrome/375-dark-Gallery.png).
- Timeline at 320 px. [After](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/mobile-final-chrome/320-dark-Timeline.png).
- Final mobile verification passed 154 Chrome checks, 154 Edge checks and 10 isolated backend scenarios. The admin production build passed. [Chrome results](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/mobile-final-chrome/results.json), [Edge results](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/mobile-verified-msedge/results.json), [integration results](C:/Users/froem/.codex/visualizations/2026/12/23/01a2a227-21db-7662-9014-3cb2a12fa23a/mobile-final-local-integration.json).
