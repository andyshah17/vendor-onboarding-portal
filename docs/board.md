# Task board

Kept by the scrum-master agent. Statuses: Backlog, In progress, In QA, In review, Done.

## Backlog

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|
| T6d | Edit form + delete with confirmation | frontend-dev | | | Move StatusBadge into components/ (it is copied in the list and detail pages). |
| T7 | README, screenshots, demo prep | Dhruv | | | Also commit docs/vendor-portal-discussion.md (Dhruv, 2026-12-22): update sections 1, 7, 10 or mark as a 22 Dec snapshot; check no spec wording is copied. |
| T8 | Bonus (only if all the above works): login, CSV export/import, audit log | (unassigned) | | | |

## In progress

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|
| T6 | React frontend | frontend-dev | | | Split into T6a-T6d (Dhruv, 2026-12-22); T6e added 2026-12-23. Plain JavaScript, plain CSS, Vite, react-router-dom. |

## In QA

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|

## In review

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|
| T6e | Simplify the script/style matcher in frontend/src/validation.js | frontend-dev | `claude/T6e-simple-matcher` | | Dhruv decided 2026-12-23. The matcher is one regex copied from the backend's pattern; validation.js went from 365 to 308 lines. Accepted differences from Python on crafted rare-Unicode input (İ ı ſ, non-English letters or digits after the tag name, rare spaces before >) are recorded in CLAUDE.md and in known-difference test tables. QA round 1 PASS, no findings, 1891/1891 tests on two runs, lint and build clean. Waiting for Dhruv's Gate 2. |

## Done

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|
| T1 | Update local DB for unique GST (`ALTER TABLE vendors ADD UNIQUE KEY uq_vendors_gst (gst_number);`) if created before 22 Dec | Dhruv | | | Checked 2026-12-22: uq_vendors_gst present on vendor_portal. |
| T2 | File-handling module: MIME/size check, naming, save/delete, with tests (pilot) | backend-dev | `claude/T2-file-handling` | 8 | QA round 1 FAIL (6 Windows filename cases), fixed in 2fff8d8; QA round 2 PASS, 466 passed / 2 skipped. Merged 2026-12-22. |
| T3 | FastAPI app + create-vendor endpoint; start Postman collection | backend-dev | `claude/T3-create-vendor` | 9 | POST /vendors + Postman collection started. QA PASS first round, 643 passed / 2 skipped. GET /documents/{id} moved to T4. Merged 2026-12-22. |
| T4 | List endpoint: pagination, search, filters | backend-dev | `claude/T4-read-endpoints` | 10 | GET /vendors (page/search/filters), GET /vendors/{id}, GET /documents/{id} (view/download). QA round 1 FAIL (5 cases: ids/pages over Python's 4300-digit int limit gave 500), fixed in 8082d45; QA round 2 PASS, 1030 passed / 2 skipped. Merged 2026-12-22. |
| T5 | Update and delete endpoints | backend-dev | `claude/T5-edit-delete` | 11 | PUT /vendors/{id} (full update, replace/add documents, GST/PAN change needs a new document, old files deleted after commit), DELETE /vendors/{id} (soft, 204, files kept). QA round 1 FAIL (2 races: deadlock -> 500; 200 with null body), fixed in 67b4ad2/8b40f60/6f7c307 (no gap locks, retry once on deadlock, read back before commit); QA round 2 PASS, 1292 passed / 2 skipped. Merged 2026-12-22. |
| T6a | Setup + vendor list page | frontend-dev | `claude/T6a-setup-list` | 12 | Vite + React + router; list with search (300 ms debounce), filters, paging in the URL. QA round 1 FAIL (stale-closure filter loss, crash on bad body, raw JSON error, impossible dates), round 2 FAIL (debounce vs Back races), search box redesigned in f19b520; QA round 3 PASS, 233 passed. Merged 2026-12-22. |
| T6b | Create-vendor form at /vendors/new | frontend-dev | `claude/T6b-create-form` | 13 | QA round 1 FAIL (12 JS-vs-Python mismatches in script/style HTML stripping, rare Unicode case letters), fixed; tech lead added a clearer message for a 422 with no field messages, dropped blank messages, and a safe-integer vendor id check. QA round 2 PASS, 1792/1792 tests, lint and build clean. Merged 2026-12-23. |
| T6c | Detail page with document view/download | frontend-dev | `claude/T6c-detail-page` | 15 | QA round 1 FAIL (2 low-severity bugs: dot-id path trick `/vendors/..`; long name without spaces not wrapping), fixed: only all-digit ids are sent to the server, names wrap. QA round 2 PASS, 1900/1900 tests, three runs, lint and build clean. "Vendor created." cleared after the first view; "!" kept before field errors. Merged 2026-12-23. |

Non-task PRs: PR 14 "Code standards" (readable, plain code; no TypeScript), branch `claude/code-standards`, merged 2026-12-23.

## Standups

### 2026-12-23 (afternoon)

- **Done since last standup:** PR 15 (T6c) merged. T6e built: matcher is one regex copied from the backend, validation.js 365 to 308 lines; accepted differences recorded in CLAUDE.md and test tables. QA round 1 passed, 1891/1891.
- **Doing next:** Gate 2 and PR for T6e, then T6d (edit + delete).
- **Blocked:** nothing.

### 2026-12-23 (later)

- **Done since last standup:** PR 13 (T6b) and PR 14 (code standards) merged. T6c built; QA round 1 found 2 low-severity bugs, fixed; QA round 2 passed, 1900/1900. Dhruv decided: clear "Vendor created." after first view, keep "!", add T6e.
- **Doing next:** Gate 2 and PR for T6c, then T6d or T6e.
- **Blocked:** nothing.

### 2026-12-23

- **Done since last standup:** PR 12 (T6a) merged. T6b (create form) built; QA round 1 found 12 HTML-stripping mismatches with Python, fixed, plus three small tech-lead fixes; QA round 2 passed, 1792/1792.
- **Doing next:** Gate 2 and PR for T6b, then T6c (detail page).
- **Blocked:** nothing. Open question for Dhruv: clear "Vendor created." after first view (T6c).

### 2026-12-22 (end of day)

- **Done since last standup:** PR 11 (T5) merged, backend complete. T6 split into T6a-T6d. T6a built; three QA rounds, search box redesigned, now passing.
- **Doing next:** Gate 2 and PR for T6a, then T6b (create form).
- **Blocked:** nothing.

### 2026-12-22 (late)

- **Done since last standup:** PR 10 (T4) merged. T5 built; QA found 2 race conditions, developer fixed them, QA round 2 passed.
- **Doing next:** Gate 2 and PR for T5 (last backend task), then T6 (React frontend).
- **Blocked:** nothing.

### 2026-12-22 (night)

- **Done since last standup:** PR 9 (T3) merged. T4 built by backend-dev; QA found 5 long-number crashes, developer fixed them, QA round 2 passed. Dhruv decided search ignores accents.
- **Doing next:** Gate 2 and PR for T4, then T5 (update and delete).
- **Blocked:** nothing.

### 2026-12-22 (evening)

- **Done since last standup:** PR 8 (T2) merged. T1 confirmed done. MySQL login `vendor_app` and test database set up by Dhruv. T3 built by backend-dev; QA passed first round.
- **Doing next:** Gate 2 and PR for T3, then T4.
- **Blocked:** nothing.

### 2026-12-22 (afternoon)

- **Done since last standup:** Agent-team PR 7 merged. T2 built by backend-dev; QA round 1 found 6 Windows filename issues, developer fixed them, QA round 2 passed.
- **Doing next:** T2 waiting for Dhruv's Gate 2, then its PR; then T3.
- **Blocked:** nothing.

### 2026-12-22

- **Done since last standup:** Agent team setup built on branch `claude/agent-team`: role agents (scrum-master, backend-dev, frontend-dev, qa-tester), this board, tech-lead rules in CLAUDE.md. Not yet pushed or merged.
- **Doing next:** Nothing on the board has started; T1 to T8 are in Backlog.
- **Blocked:** nothing.
