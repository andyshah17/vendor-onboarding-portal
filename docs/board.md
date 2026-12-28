# Task board

Kept by the scrum-master agent. Statuses: Backlog, In progress, In QA, In review, Done.

## Backlog

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|
| T8d | CSV import with failed-rows report | (unassigned) | | | Split from T8 by Angad 2026-12-24. Blocked: open mentor question on PAN cards (CLAUDE.md "Mentor's answers"). |

## In progress

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|

## In QA

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|

## In review

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|
| T8c | Admin login | backend-dev, frontend-dev; schema and docs by the tech lead | `claude/T8c-admin-login` | 24 | Split from T8 by Angad 2026-12-24. Gate 1 (2026-12-24): Angad took the tech lead's picks: a session cookie with a sessions table, `python -m app.create_admin`, and existing tests kept signed in through a conftest override. Schema and docs by the tech lead: `admins` and `sessions` in schema.sql, new backend/add_auth_tables.sql, ER diagram and flowchart; ER diagram PNG/SVG not regenerated. Backend built in two steps; interrupted once when the session ended, resumed 2026-12-28. Backend: auth.py, accounts.py, create_admin.py; `require_admin` on every route (401 "Please sign in."); /login, /logout, /me; HttpOnly SameSite=Lax 8-hour cookie; the audit log's changed_by is the username. Frontend: login page, session gate with a safe `next`, header showing who is signed in and Log out, "Your session ended" mid-use. Angad accepted two additions: "Try again" when /me fails, and a safe `next` when already signed in. QA round 1 FAIL: a lone surrogate gave a 500, and the collation let `ádmin1` / `admin१` sign in as `admin1`. Angad decided login names may only contain letters, digits, dot, underscore or dash, and the page and the server say so (422 with the message). Both fixed; README line added (same host name for the page and the API). QA round 2 PASS: backend 1694 passed / 2 skipped, frontend 2829, lint and build clean; the round-1 live browser check passed. PR 24 opened 2026-12-28. After merge, Angad runs add_auth_tables.sql as root and creates an admin. |

## Done

| ID | Task | Owner | Branch | PR | Notes |
|---|---|---|---|---|---|
| T1 | Update local DB for unique GST (`ALTER TABLE vendors ADD UNIQUE KEY uq_vendors_gst (gst_number);`) if created before 22 Dec | Angad | | | Checked 2026-12-22: uq_vendors_gst present on vendor_portal. |
| T2 | File-handling module: MIME/size check, naming, save/delete, with tests (pilot) | backend-dev | `claude/T2-file-handling` | 8 | QA round 1 FAIL (6 Windows filename cases), fixed in 2fff8d8; QA round 2 PASS, 466 passed / 2 skipped. Merged 2026-12-22. |
| T3 | FastAPI app + create-vendor endpoint; start Postman collection | backend-dev | `claude/T3-create-vendor` | 9 | POST /vendors + Postman collection started. QA PASS first round, 643 passed / 2 skipped. GET /documents/{id} moved to T4. Merged 2026-12-22. |
| T4 | List endpoint: pagination, search, filters | backend-dev | `claude/T4-read-endpoints` | 10 | GET /vendors (page/search/filters), GET /vendors/{id}, GET /documents/{id} (view/download). QA round 1 FAIL (5 cases: ids/pages over Python's 4300-digit int limit gave 500), fixed in 8082d45; QA round 2 PASS, 1030 passed / 2 skipped. Merged 2026-12-22. |
| T5 | Update and delete endpoints | backend-dev | `claude/T5-edit-delete` | 11 | PUT /vendors/{id} (full update, replace/add documents, GST/PAN change needs a new document, old files deleted after commit), DELETE /vendors/{id} (soft, 204, files kept). QA round 1 FAIL (2 races: deadlock -> 500; 200 with null body), fixed in 67b4ad2/8b40f60/6f7c307 (no gap locks, retry once on deadlock, read back before commit); QA round 2 PASS, 1292 passed / 2 skipped. Merged 2026-12-22. |
| T6a | Setup + vendor list page | frontend-dev | `claude/T6a-setup-list` | 12 | Vite + React + router; list with search (300 ms debounce), filters, paging in the URL. QA round 1 FAIL (stale-closure filter loss, crash on bad body, raw JSON error, impossible dates), round 2 FAIL (debounce vs Back races), search box redesigned in f19b520; QA round 3 PASS, 233 passed. Merged 2026-12-22. |
| T6b | Create-vendor form at /vendors/new | frontend-dev | `claude/T6b-create-form` | 13 | QA round 1 FAIL (12 JS-vs-Python mismatches in script/style HTML stripping, rare Unicode case letters), fixed; tech lead added a clearer message for a 422 with no field messages, dropped blank messages, and a safe-integer vendor id check. QA round 2 PASS, 1792/1792 tests, lint and build clean. Merged 2026-12-23. |
| T6c | Detail page with document view/download | frontend-dev | `claude/T6c-detail-page` | 15 | QA round 1 FAIL (2 low-severity bugs: dot-id path trick `/vendors/..`; long name without spaces not wrapping), fixed: only all-digit ids are sent to the server, names wrap. QA round 2 PASS, 1900/1900 tests, three runs, lint and build clean. "Vendor created." cleared after the first view; "!" kept before field errors. Merged 2026-12-23. |
| T6e | Simplify the script/style matcher in frontend/src/validation.js | frontend-dev | `claude/T6e-simple-matcher` | 16 | Angad decided 2026-12-23. The matcher is one regex copied from the backend's pattern; validation.js went from 365 to 308 lines. Accepted differences from Python on crafted rare-Unicode input are recorded in CLAUDE.md and in known-difference test tables. QA round 1 PASS, 1891/1891 tests on two runs. PR 16 also fixed the user's name to Angad across the repo. Merged 2026-12-23. |
| T6d | Edit vendor form | frontend-dev | `claude/T6d-edit-vendor` | 17 | Angad split T6d on 2026-12-23 (edit = T6d, delete = T6f). Edit page at /vendors/:id/edit, reusing VendorForm with an `existing` prop; the edit document rules copy the backend's check_edit_files. Angad's GST note ("Saving will delete the GST certificate on file."). "Vendor updated." shows once. StatusBadge moved to components/. QA round 1 PASS, no defects, 2282/2282 tests on 3 runs. A follow-up commit sped up three slow developer tests (about 3 s to under 0.8 s), verified with 2 more full runs. Merged 2026-12-23. |
| T6f | Delete vendor with confirmation | frontend-dev | `claude/T6f-delete-vendor` | 18 | A React confirmation panel on the detail page (role=alertdialog, focus on Cancel, Escape closes). After the delete it goes to the list with replace, so Back skips the deleted vendor. "Vendor deleted." / "This vendor was already deleted." shown once on the list. api.js got a sendRequest/requestJson split for the 204. QA round 1 PASS, no defects: 2394/2394 tests on 3 runs, lint and build clean. Merged 2026-12-23. |
| T6 | React frontend | frontend-dev | | | All parts merged (PRs 12, 13, 15, 16, 17, 18). |
| T7 | README, screenshots, demo prep | Angad | `claude/T7-docs` | 19 | Main README rewritten (setup, stack, API, validation, ER diagram, screenshots, decisions). frontend/README updated. docs/vendor-portal-discussion.md committed, brought up to 23 Dec, name corrected, checked against the assignment for copied phrases (none). New docs/demo-script.md (8-minute walkthrough, Q&A, screenshot list). docs/README index; CLAUDE.md schema-load command made PowerShell-safe. QA round 1 FAIL (PowerShell can't use `<`; venv activate blocked by script policy; a demo step would delete a GST certificate), all fixed. QA round 2 FAIL (full-path mysql command missing), fixed with QA's tested command. Screenshots: Angad takes 7, named in demo-script.md, for a follow-up PR. Merged 2026-12-23. |
| T8a | CSV export | backend-dev, frontend-dev | `claude/T8a-csv-export` | 21 | Split from T8 by Angad 2026-12-24; CSV only (no Excel). Backend and frontend on one branch: GET /vendors/export and an Export CSV link on the list for the vendors shown. QA round 1 PASS: backend 1361 passed / 2 skipped; frontend 2478 passed; lint clean, build OK. Merged 2026-12-24. |
| T8b | Audit log: who changed what, when ("who" is `admin` until login) | backend-dev, frontend-dev; schema and docs by the tech lead | `claude/T8b-audit-log` | 22 | Split from T8 by Angad 2026-12-24; order T8a, T8b, T8c, T8d. Angad chose one Audit log page (all vendors, deletes included) over a per-vendor history. backend-dev stopped at the start: its rules forbid editing schema.sql and docs/ (the tech lead should have caught this at Gate 1). Angad decided the tech lead makes those edits: audit_log in schema.sql, new backend/add_audit_log.sql (for an existing database, drops nothing), ER diagram and flowchart; ER diagram PNG/SVG not regenerated. Backend: GET /audit-log; create, edit (only changed fields) and delete write a log row in the same transaction. Frontend: /audit-log page and a header nav; Labels and Pagination now shared. QA round 1 PASS: backend 1459 passed / 2 skipped, frontend 2608, lint and build clean, live browser check at wide and 400 px. Angad kept date+time and section-style nav highlighting, and asked for changes in form order (MySQL re-sorts JSON keys); fixed. QA round 2 FAIL: an unknown field named like a built-in ("constructor") showed function text as its label; fixed (Object.hasOwn). QA round 3 PASS: frontend 2616. Merged 2026-12-24; Angad added audit_log to vendor_portal with add_audit_log.sql (checked). |

Non-task PRs: PR 14 "Code standards" (readable, plain code; no TypeScript), branch `claude/code-standards`, merged 2026-12-23. PR 20 "Fix PyMySQL version" (requirements.txt asked for PyMySQL 2.2.8, which does not exist, so a fresh install failed; now `>=1.2.4`), branch `claude/fix-pymysql-version`, by the tech lead, merged 2026-12-24. PR 23 "Error summary labels" (the form's error summary showed function text for a server error key like "constructor"; fixed with Object.hasOwn, as in T8b's audit page), branch `claude/fix-error-summary-labels`, frontend-dev; QA round 1 PASS (frontend 2681). Merged 2026-12-24.

## Standups

### 2026-12-28

- **Done since last standup:** PR 23 (error summary labels) merged. T8c (admin login) built. QA round 1 FAIL (500 on a lone surrogate; look-alike names signed in as another admin); Angad limited login name characters; fixed. QA round 2 PASS: backend 1694 passed / 2 skipped, frontend 2829, lint and build clean.
- **Doing next:** Gate 2 and PR for T8c, then screenshots, the demo script and practice.
- **Blocked:** T8d waits on the mentor's answer about PAN cards.

### 2026-12-24 (late afternoon)

- **Done since last standup:** PR 22 (T8b audit log) merged; Angad added the audit_log table to the real database. Follow-up fix for the form's error summary built; QA round 1 PASS (frontend 2681).
- **Doing next:** PR for the error-summary fix, then T8c (admin login).
- **Blocked:** T8d waits on the mentor's answer about PAN cards.

### 2026-12-24 (afternoon)

- **Done since last standup:** PR 21 (T8a) merged. T8b (audit log) built: one Audit log page; schema and docs edits by the tech lead, as Angad decided. QA round 1 passed: backend 1459 passed / 2 skipped, frontend 2608, lint and build clean. Changes now shown in form order, per Angad.
- **Doing next:** Gate 2 and PR for T8b.
- **Blocked:** T8d waits on the mentor's answer about PAN cards.

### 2026-12-24 (morning)

- **Done since last standup:** PR 19 (T7) and PR 20 (PyMySQL version fix) merged. Angad split T8 into T8a-T8d, CSV only. T8a (CSV export) built; QA round 1 passed: backend 1361 passed / 2 skipped, frontend 2478, lint and build clean.
- **Doing next:** Gate 2 and PR for T8a, then T8b (audit log).
- **Blocked:** T8d waits on the mentor's answer about PAN cards.

### 2026-12-23 (late night)

- **Done since last standup:** PR 18 (T6f) merged; T6 done. T7 docs written: README rewrite, frontend/README, discussion doc, demo script, docs index. QA round 1 FAIL (PowerShell setup, demo step), fixed; round 2 FAIL (mysql full path), fixed.
- **Doing next:** Gate 2 and PR for T7; Angad takes 7 screenshots. T8 (bonus) on 2026-12-24.
- **Blocked:** nothing.

### 2026-12-23 (night)

- **Done since last standup:** PR 17 (T6d) merged. T6f (delete with confirmation) built; QA round 1 passed with no defects, 2394/2394 on 3 runs, lint and build clean. Angad: leave the bonus (T8) for 2026-12-24.
- **Doing next:** Gate 2 and PR for T6f (last part of T6), then T7.
- **Blocked:** nothing.

### 2026-12-23 (evening)

- **Done since last standup:** PR 16 (T6e) merged; it also fixed the user's name to Angad across the repo. Angad split T6d (edit = T6d, delete = T6f). T6d built; QA round 1 passed, 2282/2282 on 3 runs; three slow tests sped up, 2 more full runs clean.
- **Doing next:** Gate 2 and PR for T6d, then T6f (delete with confirmation).
- **Blocked:** nothing.

### 2026-12-23 (afternoon)

- **Done since last standup:** PR 15 (T6c) merged. T6e built: matcher is one regex copied from the backend, validation.js 365 to 308 lines; accepted differences recorded in CLAUDE.md and test tables. QA round 1 passed, 1891/1891.
- **Doing next:** Gate 2 and PR for T6e, then T6d (edit + delete).
- **Blocked:** nothing.

### 2026-12-23 (later)

- **Done since last standup:** PR 13 (T6b) and PR 14 (code standards) merged. T6c built; QA round 1 found 2 low-severity bugs, fixed; QA round 2 passed, 1900/1900. Angad decided: clear "Vendor created." after first view, keep "!", add T6e.
- **Doing next:** Gate 2 and PR for T6c, then T6d or T6e.
- **Blocked:** nothing.

### 2026-12-23

- **Done since last standup:** PR 12 (T6a) merged. T6b (create form) built; QA round 1 found 12 HTML-stripping mismatches with Python, fixed, plus three small tech-lead fixes; QA round 2 passed, 1792/1792.
- **Doing next:** Gate 2 and PR for T6b, then T6c (detail page).
- **Blocked:** nothing. Open question for Angad: clear "Vendor created." after first view (T6c).

### 2026-12-22 (end of day)

- **Done since last standup:** PR 11 (T5) merged, backend complete. T6 split into T6a-T6d. T6a built; three QA rounds, search box redesigned, now passing.
- **Doing next:** Gate 2 and PR for T6a, then T6b (create form).
- **Blocked:** nothing.

### 2026-12-22 (late)

- **Done since last standup:** PR 10 (T4) merged. T5 built; QA found 2 race conditions, developer fixed them, QA round 2 passed.
- **Doing next:** Gate 2 and PR for T5 (last backend task), then T6 (React frontend).
- **Blocked:** nothing.

### 2026-12-22 (night)

- **Done since last standup:** PR 9 (T3) merged. T4 built by backend-dev; QA found 5 long-number crashes, developer fixed them, QA round 2 passed. Angad decided search ignores accents.
- **Doing next:** Gate 2 and PR for T4, then T5 (update and delete).
- **Blocked:** nothing.

### 2026-12-22 (evening)

- **Done since last standup:** PR 8 (T2) merged. T1 confirmed done. MySQL login `vendor_app` and test database set up by Angad. T3 built by backend-dev; QA passed first round.
- **Doing next:** Gate 2 and PR for T3, then T4.
- **Blocked:** nothing.

### 2026-12-22 (afternoon)

- **Done since last standup:** Agent-team PR 7 merged. T2 built by backend-dev; QA round 1 found 6 Windows filename issues, developer fixed them, QA round 2 passed.
- **Doing next:** T2 waiting for Angad's Gate 2, then its PR; then T3.
- **Blocked:** nothing.

### 2026-12-22

- **Done since last standup:** Agent team setup built on branch `claude/agent-team`: role agents (scrum-master, backend-dev, frontend-dev, qa-tester), this board, tech-lead rules in CLAUDE.md. Not yet pushed or merged.
- **Doing next:** Nothing on the board has started; T1 to T8 are in Backlog.
- **Blocked:** nothing.
