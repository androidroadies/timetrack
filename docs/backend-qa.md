# TimeTrack backend QA report

## Scope and results

The admin page at http://localhost:5174/ returned HTTP 200. Its configuration points to a non-local Supabase project. No application API requests were sent through that proxy. The local Vitest suite ran against repository code and synthetic fixtures. The two organisation records used in the new tests were in-memory fixtures.

| Verification | Result |
| --- | --- |
| Baseline Vitest | 64 passed across 18 files |
| Audit run before removal of the added regression file | 74 passed across 19 files |
| Newly exercised backend actions | 4 handler actions with a mocked database, plus the checkout calculation helper |
| End-to-end backend actions verified against the site | 0 |
| Coverage and performance | No coverage percentage, throughput, latency or resource benchmark collected |

## Architecture and verification plan

TimeTrack has two backends. Electron uses a privileged main process, Zod-validated IPC, local atomic JSON, platform-protected session credentials, an encrypted offline queue and Google Drive APIs. The web admin and Supabase desktop mode use a Supabase Edge Function with action dispatch, session and organisation checks, a service-role data client, Postgres migrations and Google Drive integration. The attendance service is dispatched from the same Edge Function. A scheduled retention task and desktop monitor timers run separate background workflows.

| Modules | Local QA performed and remaining verification |
| --- | --- |
| Authentication and sessions, organisation management, super admin | Existing auth and multi-organisation suites ran. Verify login throttling, expiry, revocation, disabled accounts, permissions and cross-organisation CRUD/search/export through an isolated Supabase stack. |
| Employees, schedules, policy, settings | Added scoped employee checks on attendance and leave writes and shift assignment. Verify valid writes, bulk assignment, defaults, history and settings against persisted fixtures. |
| Check-in/out, attendance, breaks | Verified six duration scenarios. Exercise retry races, concurrent breaks, midnight, holidays, paid breaks and restart recovery using persisted sessions. |
| Leave | Verified foreign employee rejection in the handler fixture. Exercise approvals, cancellations, balance accounting, overlapping requests and half-day reporting with transaction and concurrency tests. |
| Overview, reports, exports | Existing report and pagination suites ran. Reconcile dashboard, daily/monthly, attendance, working hours, breaks, overtime and leave against persisted source records. Validate supported export formats and formula escaping. |
| Devices, timeline, gallery, alerts, employee audit | Existing monitoring, desktop, and Drive suites ran. Verify local endpoint ownership, upload validation, private retrieval, audit consistency and deactivation. |
| App usage, USB, website blocking, live screen, screenshot flags, retention | Identified additional paths in the repository. Verify role scoping, retry and cleanup against isolated backend and storage fixtures. |

## Findings and fixes

| ID | Severity | Root cause and observed behavior | Expected behavior and fix | Regression and status |
| --- | --- | --- | --- | --- |
| QA-01 | P0 | Attendance check-in, manual correction, leave application and shift assignment scoped the row's organisation without validating the referenced employee's organisation. Shift assignment also accepted a shift reference without checking its organisation. The foreign keys validate existence independently. | Require employee membership for these writes, check active status for new activity and verify the shift belongs to the organisation. Historical manual corrections can still reference inactive employees in the same organisation. | Four handler-level foreign-employee denial tests passed. Shift-reference behavior and storage enforcement still require integration verification. Application guards implemented. |
| QA-02 | P1 | Checkout computed time early by subtracting scheduled end from actual checkout. This reversed the sign and suppressed early departures while allowing late departures to trigger the flag. | Calculate the interval from checkout to scheduled end, preserving the grace period. | Six calculator regressions passed, including one hour early and one hour late. Stored historical flags were not rewritten. |

## Open findings and release assessment

- QA-03 (P1, code review). Check-in reads state and then performs an unconditional upsert on conflict. Competing requests can both pass the read and update the same check-in. Verify a single successful transition and a stable original timestamp with an isolated concurrency fixture.
- QA-04 (P1, code review). Checkout closes breaks and updates attendance in separate database writes. A partial failure can leave attendance active with a closed break. Verify transaction and retry behavior on a local database.
- QA-05 (P1, code review). Manual corrections update timestamps while retaining previous calculated totals. Verify recalculation, interval validation and atomic audit persistence with database fixtures.
- QA-06 (P1, code review). Scheduled timestamp construction supports Kolkata explicitly and treats other timezone settings as UTC. Verify configured timezone conversion, daylight-saving rules and overnight checkout before release.
- QA-07 (P2, code review). Break durations are floored individually before aggregation. Multiple fractional-minute breaks can undercount actual break time. Verify second-level calculations and compatibility with existing minute-based report columns.

Production readiness remains unverified. The release checklist requires two persisted local organisations, isolated authentication and storage, concurrency tests, report reconciliation, export and retention verification, and measured load tests. No live security finding was reproduced against a deployed environment. No dependency audit, remote storage verification or production changes were performed.

## Changed files

- supabase/functions/admin-api/attendance.ts
The ten added regression tests were executed during the audit. The test file was subsequently removed at the user's request.
- docs/backend-qa.md
