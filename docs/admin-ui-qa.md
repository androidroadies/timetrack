# TimeTrack admin UI QA

## Second pass, 24 December 2026

**Status: the admin UI is ready for release review, with the open items listed below.** All findings of this pass are fixed and retested. Nothing is committed. Saving against a real database was not repeated in this pass, and Apple Safari and screen readers were not tested.

### Method

- The app ran as a production build on a local address with synthetic data only: 61 users, very long names and emails, 45 alerts, 24 organizations. No request reached the live Supabase project and no real record was read or changed.
- The untouched code was built separately, so the main checks could run on both the old and the new build.
- Each view was opened in a real browser and tested for page overflow, cut-off text, overlapping or small controls, console errors, failed requests and WCAG rules (axe).

### Routes and views

25 destinations plus Login, Create Organization and Super Admin, 42 views in total including tabs: Overview (daily, breakdown, trends, devices, log), Employees, Teams (info, members, tracking, rules), Work Schedule (shifts, assignments, holidays), Attendance, Breaks (daily, monthly, settings), Leaves (requests, types), Devices, Timeline, Gallery, Alerts (logs, rules), Chat Overview, Groups, Shared Files, Chat Settings, Daily Attendance, Monthly Attendance, Check-In / Check-Out, Working Hours, Break Report, Leave Report, Overtime Report, Employee Audit, Attendance Policy, Settings, Login, Create Organization, Super Admin (organizations, audit).

### Results

| Check | Old build | New build |
| --- | ---: | ---: |
| Layout and accessibility audit, 504 screens (Chrome) | 211 screens with findings | 0 |
| Behaviour checks, 56 (Chrome) | 31 of 55 failed, 1 not run | 56 passed |
| Behaviour checks, 56 each in Edge, Firefox and WebKit | not run | 168 passed |
| Layout and accessibility audit at 1440 × 900, light, 42 screens each in Edge, Firefox and WebKit | not run | 126 passed |
| Earlier QA script, 16 size and theme combinations (Chrome) | 2 failed (small run) | 476 of 476 passed |
| Unit tests | 166 passed | 166 passed |
| Type checks, admin and desktop | passed | passed |
| Builds: admin, desktop window, desktop main process | admin passed | all passed |
| Lint | the repository has no lint script | not applicable |

The 504 screens are 42 views at 1920 × 1080, 1440 × 900, 1366 × 768, 1280 × 720, 1024 × 768, 768 × 1024, 390 × 844 and 375 × 667. Light and dark were both used at 1440 and 375. The three other wide sizes ran in light and the three other narrow sizes in dark. The total includes 42 screens with empty data and 42 with failing requests. The overlap rule ignores the pinned Actions column, which covers its neighbour by design. Axe ran at 1440 and 375 with full data, and found 97 violations on the old build and none on the new one.

The two failures of the earlier script were outdated checks, not app bugs: one looked for a button that is now a tab, the other used an old alert data format. Both were updated.

### Issue register

All issues below are resolved. No P0 issue was found.

| ID | Severity | Route | Reproduction | Expected | Observed before | Resolution |
| --- | --- | --- | --- | --- | --- | --- |
| QA-15 | P1 | Monthly Attendance | Print or save as PDF. | All days of the month. | The table was wider than the page and days 23 to 31 were cut off. | The calendar fits one landscape page. |
| QA-16 | P1 | All tables with pages | Print a report with more than 20 rows. | Every row. | Only the page on screen was printed, 20 of 59 rows. | Printing includes all rows, repeats the table header and states the date and timezone. |
| QA-17 | P1 | Employee drawer | Open a screenshot in the drawer and press Next. | The next screenshot. | The whole drawer closed. | The drawer ignores clicks that belong to the viewer inside it. |
| QA-18 | P1 | Teams, phone and tablet | Open a team at 375 px. | The page fits the screen. | The page scrolled sideways and buttons were off screen. | Removed the inline style that caused it. |
| QA-19 | P1 | Employees, Overview devices, Team members, Breaks, Leaves | Use long names at 1440 px. | Row actions can be reached. | The last columns were 69 to 1417 px off screen. | Long names wrap and the Actions column stays pinned at the right. |
| QA-20 | P1 | Teams, Work Schedule, Alerts, Employee Audit | Let the request fail. | An error with a retry. | The page said there was no data. | Shows "could not be loaded" with a Try again button. Leaves, Breaks and Alert Rules use the same state. |
| QA-21 | P1 | Settings, Attendance Policy, Chat Settings | Edit a value, then open another section. | A warning. | The edits were lost without notice. | Asks before leaving, also for Back, reload and closing the tab. |
| QA-22 | P2 | Attendance reports | Switch between report tabs. | Title, address and menu follow. | They stayed on the first report, so reload opened the wrong one. | Each tab is now its own route. Leave and Break report tabs also open the matching section. |
| QA-23 | P2 | Employee drawer | Press Tab repeatedly. | Focus stays in the drawer. | Focus moved to the page behind. | Uses the same native dialog as other overlays. |
| QA-24 | P2 | Phone menu | Open the menu and press Tab. | Focus stays in the menu. | Focus moved to the page behind. | The page behind is inactive while the menu is open. |
| QA-25 | P2 | Sidebar | Open Settings by direct link at 720 px height. | The active item is visible. | It was below the visible part of the menu. | The menu scrolls to it. |
| QA-26 | P2 | Attendance, Leave and Alert exports | Export CSV or Excel. | The labels shown on screen. | Codes such as `missing_checkout`. | Exports use the screen labels. |
| QA-27 | P2 | Leaves, Leave Report | Filter by status. | Cancelled can be chosen. | The option was missing and cancelled requests looked like pending ones. | Added the option and a neutral badge. |
| QA-28 | P2 | Alert Rules | Open at 1440 px. | Compact rows. | Action icons stacked and rows were 201 px tall. | Icons stay on one line. |
| QA-29 | P2 | All reports, dark theme | Print. | Readable text. | Pale status labels on white paper. | Printing always uses the light colours. |
| QA-30 | P2 | All dialogs | Scroll with a dialog open. | The page behind stays still. | It scrolled. | Locked while a dialog is open. |
| QA-31 | P2 | All forms in dialogs | Select text in a field and release the mouse outside. | The form stays open. | It closed and the input was lost. | Closes only when the press also started outside. |
| QA-32 | P2 | Attendance, Work Schedule, Breaks, Leaves, Alerts, chat pages | Press Refresh in the header. | The page's data reloads. | Only the shared dashboard data reloaded. | Reloads the page's own data. Skipped while there are unsaved edits. |
| QA-33 | P2 | Sidebar labels, Gallery avatars, scrolling tables | Run axe. | WCAG AA contrast, and scroll areas reachable by keyboard. | 97 violations. | Adjusted colours, and scrolling tables can receive focus. |
| QA-34 | P3 | All | Look at the browser tab. | The section name. | The same title everywhere. | "Employees · Sky Track" and so on. |
| QA-35 | P3 | Many | Look at long names and small icons. | Full text on hover, targets of at least 24 px. | 355 cut-off texts without a tooltip and 257 small targets across the matrix. | Text wraps or has a tooltip, and targets are at least 24 px. |
| QA-36 | P3 | Overview, Work trends, Employee drawer | Compare charts. | One colour per measure. | Active, idle and productive time changed colour between pages. | Shared chart colours for both themes. |
| QA-37 | P3 | Several | Compare wording. | One term each. | Organisation and Organization, TimeTrack and Sky Track Super Admin, Early out and Early Departures, 125m and 2h 05m. | Unified. |
| QA-38 | P3 | Overview, Attendance, Super Admin on phones | Open at 375 px. | Full values. | The year was cut off in the date field, and some labels and search fields were too narrow. | Adjusted. |

By severity: 7 P1, 12 P2 and 5 P3, all fixed.

### Shared components

- Alert type names, colours and icons existed three times and now live in `alerts/alertTypes.tsx`.
- Four separate Attendance report screens became one, controlled by the route.
- The sort button in table headings has one style, `.table-sort`, in place of two.
- The extra Refresh buttons on Timeline, Alert Logs and Alert Rules were removed because the header button now does the same.
- The Alerts filter reset existed twice, and switching to Alert Logs sent one unneeded request. Both are gone.
- Improved: Modal, TableFrame, Sidebar, StatCard, EmployeeMultiPicker, the employee drawer and the screenshot viewer.
- New: `hooks/useReportDirty.ts` for the unsaved changes warning. The warning itself uses the existing ConfirmDialog.

### Performance

Measured on one computer with local data and nothing else running, five alternating runs: first load 154 ms before and 162 ms after, changing section 338 ms before and 322 ms after, largest layout shift 0.047 before and 0.011 after. The main script grew from 338 to 341 kB. Memory over long sessions was not measured.

### Open items

| Item | Status |
| --- | --- |
| Saving, deleting and role checks against a real database | Not run in this pass. The local Supabase stack needs Docker, which was not running. This pass changed no backend code or request format. |
| Apple Safari | Untested, needs a Mac or iPhone. WebKit, its engine, passed. |
| Screen readers | Untested. Axe finds only part of WCAG 2.2 AA problems, so this is not a full conformance claim. |
| Excel files opened in Excel, and printing on paper | Untested. The CSV contents were checked, and print output was checked as PDF from Chrome only. |
| Live screen view and voice or video calls | Untested, they need a connected desktop app. |
| Wide tables at 1440 px | Employees, Team members and Alert Rules still scroll sideways inside the table. The pinned Actions column covers part of the column next to it until scrolled. |
| Pixel comparison against saved screenshots | Not set up. The audit detects layout faults, not intended design changes. |

### Follow-up: menu changes

- **Settings** is one entry under Configuration, with the same kind of submenu as Reports: Monitoring Settings (before: Settings), Attendance Policy, Break Settings (before: a tab of Breaks and Break Report), Leave Types (before: a tab of Leaves and Leave Report), Alert Rules (before: a tab of Alerts) and Chat Settings (before: under Communication).
- **Employee Audit** is now part of the Reports submenu.
- The **Communication** section (Chat Overview, Groups, Shared Files) is hidden and links to it lead to Overview. The code is still there: remove the `visible` line of that group in `navConfig.ts` to bring it back. While it is hidden, admins cannot change chat permissions per employee, delete groups, or view shared files and reported messages.
- Permissions and requests are unchanged. Old links to Settings, Attendance Policy, Chat Settings and Employee Audit still open the right page.
- Managers keep Alert Rules. They now see the Settings menu with only that page in it, and all other settings pages stay admin-only. Tracking settings of a single team stay in Teams.

Two more faults were found and fixed while retesting:

| Page | Steps | Expected | Before | Fix |
| --- | --- | --- | --- | --- |
| Monitoring Settings | Edit a value at the moment the page appears, then leave. | A warning. | The page did not count the edit as unsaved, so it was lost without notice. | The page no longer clears its "edited" state after it has appeared. |
| Break Settings | Fill in part of a break type, then leave. | A warning. | The entry was lost without notice. | Asks before leaving, like the other settings pages. |

All checks were repeated on the final build: 75 behaviour checks passed in each of Chrome, Edge, Firefox and WebKit, the layout and accessibility audit had no findings on 468 screens (39 views, without the three hidden pages), and the earlier QA script, the 167 unit tests and the type checks passed. The checks of the hidden pages were removed from the scripts. The menu step of `scripts/admin-ui-integration-qa.mjs` was updated too, but that script was not run because it needs the local Supabase stack.

### Repeating the checks

The browser QA scripts behind these results were removed after this pass, so the layout, accessibility and behaviour checks can no longer be rerun from this repository. `scripts/admin-ui-integration-qa.mjs` remains. The first pass below explains how to run it.

### Changed files

- `src/shared/TableFrame.tsx`
- `web-admin/src/`: `main.tsx`, `style.css`, `formatters.ts`, `AlertsPage.tsx`, `DailyOverview.tsx`, `EmployeeDetailDrawer.tsx`, `GalleryPage.tsx`, `ReportPage.tsx`, `ScreenshotLightbox.tsx`, `SettingsPage.tsx`, `SuperAdminPage.tsx`, `TimelinePage.tsx`, `WorkTrends.tsx`
- `web-admin/src/alerts/`: `AlertDetailModal.tsx`, `AlertRulesTab.tsx`, `alertTypes.tsx` (new)
- `web-admin/src/attendance/`: `AttendanceReportsPage.tsx`, `AttendanceSettingsPage.tsx`, `BreakManagementPage.tsx`, `LeaveManagementPage.tsx`, `WorkSchedulePage.tsx`
- `web-admin/src/communication/AdminCommunicationPage.tsx`, `web-admin/src/teams/TeamsPage.tsx`, `web-admin/src/utils/zipDownload.ts`, `web-admin/src/hooks/useReportDirty.ts` (new)
- `web-admin/src/components/`: `EmployeeMultiPicker.tsx`, `Modal.tsx`, `StatCard.tsx`, `sidebar/Sidebar.tsx`, `sidebar/navConfig.ts`, `sidebar/types.ts`
- `tests/fullAuditHardening.test.ts`
- `scripts/`: `admin-ui-integration-qa.mjs`, and `admin-ui-qa.mjs` (removed)

Six other changed files were already in the working folder and are not part of this work: `src/main/index.ts`, `src/main/tray/trayManager.ts`, `src/renderer/SupabaseEmployeePage.tsx`, `src/renderer/hooks/useDesktopChat.ts`, `src/shared/chat.ts` and `tests/chatSystem.test.ts`.

# First pass, 23 December 2026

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

Changes authored for this audit are in `web-admin/src/main.tsx`, `web-admin/src/attendance/AttendanceReportsPage.tsx`, `web-admin/src/components/Modal.tsx`, `web-admin/src/components/sidebar/Sidebar.tsx`, `web-admin/src/style.css`, `supabase/functions/admin-api/index.ts`, `scripts/admin-ui-qa.mjs` (since removed), `scripts/admin-ui-integration-qa.mjs`, and this report. The worktree contained separate desktop, alerts, shared component and backend attendance changes.

For persisted tests, run `npm run dev:admin` with Playwright installed (`QA_PLAYWRIGHT` optionally points to a Playwright module URL) and start a dedicated local Supabase stack with this repository's migrations and Edge Function. Set `QA_LOCAL_KEY` to that stack's local publishable key and run `node scripts/admin-ui-integration-qa.mjs` while TimeTrack listens on port 5174. The runner forwards application API calls to port 54321 and creates new synthetic test organisations each time. Set `QA_INTEGRATION_OUT` to choose the result file.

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
