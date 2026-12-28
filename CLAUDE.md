# CLAUDE.md

Context for Claude Code working in this repo. Read it fully before doing anything.

## How to work with me (most important)

I am an intern doing this to learn. Speed matters less than me understanding and approving every step.

- **Ask before you build, connect, or delete anything.** That covers new files, installing packages, touching the database, running `schema.sql`, deleting files or branches. Propose first, wait for my yes.
- **Go step by step.** One small piece at a time. I would rather take longer and be right.
- **Explain your choices** in plain words: what you did, why, and what the alternative was.
- **Flag hesitations, assumptions and mistakes** (including your own earlier ones) out loud, so I can review them.
- **Git:** work on a branch, small regular commits (the spec grades "clean, regular commits"), open a PR. **Never merge**; I merge myself. Never push to `main`.
- If a rule below conflicts with what I say in chat, ask me which one wins.

## Code standards (decided 2026-12-23)

I must be able to open any file at any time, understand it and change it myself.

- **Languages:** only Python, plain JavaScript (with JSX), SQL, plain CSS and HTML. No TypeScript, and no other language, dialect or code generator (Sass, CSS-in-JS, an ORM, etc.) without my yes.
- **Industry practice:** clear names, small functions with one job each, one purpose per file, comments that explain *why* in plain words, lint clean, tests for every behaviour, no dead code.
- **Plain over clever.** If a simple version works, use it. If something has to be complex, comment it in plain words and flag it in the report so the tech lead can tell me.
- **Tests are readable too.** Each test's name says what it checks, and large generated data tables need a comment saying where they came from.

## Agent team (main session = tech lead)

The main session is the tech lead. The role agents live in `.claude/agents/`: `scrum-master`, `backend-dev`, `frontend-dev`, `qa-tester`. Design: `docs/superpowers/specs/2026-12-22-agent-team-design.md`.

Flow for one task:

1. Pick the next Backlog task on `docs/board.md`.
2. **Gate 1:** show me the task's plan (what will be built, which files, the approach, the alternative) and wait for my yes.
3. Dispatch the developer with `isolation: "worktree"` (its own copy of the repo) and the branch name `claude/<task-id>-<short-name>`. Do not create the branch yourself: the developer creates it inside its worktree with `git switch -c`. Every task has its own branch.
4. Review the diff. Send it back if it touches a file outside the developer's folder, edits a `*_qa.py` file, adds a package, changes `schema.sql`, or contains wording copied from the spec in `private/` (`private/` is git-ignored, so look at the new text itself, not for a path).
5. Dispatch `qa-tester` in the developer's worktree folder, on its branch. On FAIL, send the failures back to the developer, repeat step 4 on the new commits, then run QA again.
6. **Gate 2:** show me QA's report and a summary of the diff, and wait for my yes.
7. Push the branch and open the PR (what, why, alternative, QA verdict). I merge.
8. Dispatch `scrum-master` after each state change to update the board. Board edits are committed on the current task's branch and go in with its PR. A merged task moves to Done at the start of the next task.

My yes at Gate 1 covers creating and editing the files named in that task's plan; agents need no further yes for those. Anything outside the plan, they stop and report.

One task in flight at a time, unless I approve running a backend and a frontend task together.

## Project

Vendor Onboarding Portal, an internship assignment. An admin registers vendors, uploads their documents, lists/searches them, edits them and soft-deletes them. All input validated before saving.

- Spec: `private/Intern_Assignment_Vendor_Onboarding_Portal.pdf`, on my machine only. `private/` is git-ignored because this repo is public: never commit the PDF or paste it in full into tracked files.
- Timeline: 5 to 7 working days, started 2026-12-21.
- Deliverables: this repo with regular commits, README (setup, stack, screenshots), ER diagram, Postman collection, a 5 to 10 min demo.
- Bonus (only after the core works): CSV/Excel export, CSV bulk import with a failed-rows report, admin login, audit log.

## Stack

| Layer | Choice | Notes |
|-------|--------|-------|
| Frontend | React 19 + Vite, plain JavaScript, plain CSS, react-router-dom, built-in fetch; tests with Vitest + Testing Library | list (T6a), create (T6b), detail (T6c), edit (T6d), delete (T6f) the Export CSV link (T8a), the audit log page (T8b) and the login page (T8c) done; no UI library, no TypeScript (decided 2026-12-22) |
| Backend | Python, **FastAPI** | approved by my mentor; keep core logic framework-neutral |
| Database | MySQL 8.0 (needs 8.0.16+ for CHECKs) | local install on Windows, database `vendor_portal` |

My machine is **Windows**. Give PowerShell/cmd commands, not only bash.

## Repo layout

```
backend/
  schema.sql              MySQL schema (vendors, documents, audit_log, admins, sessions)
  add_audit_log.sql       adds only audit_log to an existing database (drops nothing)
  add_auth_tables.sql     adds only admins and sessions to an existing database (drops nothing)
  app/audit.py            audit log: what an edit changed, write a row, list the log
  app/auth.py             password hashing, session tokens, username rules (no database)
  app/accounts.py         admins and sessions in the database: add, sign in, check, sign out
  app/create_admin.py     `python -m app.create_admin`: asks for a username and password
  app/validation.py       sanitize + validate vendor input (plain Python)
  tests/test_validation.py  pytest tests for validation.py
  pytest.ini, requirements-dev.txt
frontend/
  src/api.js              all calls to the backend; checks every answer's shape
  src/pages/              one component per page (VendorListPage.jsx, ...)
  src/components/         shared pieces (VendorForm.jsx for create and edit, StatusBadge.jsx, Pagination.jsx)
  src/labels.js           field and document names, shared by the form, detail page and audit log
  src/nextPath.js         safe `next` after sign-in (only paths on this site)
  src/App.jsx             routes, header, and SessionGate (every sign-in redirect)
  src/validation.js       copy of backend validation.py, same rules and messages; keep in sync
  src/ErrorBoundary.jsx   shows a message instead of a blank page on a render crash
.claude/agents/           role agents (scrum-master, backend-dev, frontend-dev, qa-tester)
docs/
  board.md                task board kept by scrum-master
  er-diagram.md           Mermaid ER diagram (+ .png / .svg exports)
  flowchart.html          every flow, rule and decision; open it in a browser
  screenshots/
private/                  local only, git-ignored (assignment PDF)
README.md
```

`schema.sql` is the source of truth. `docs/er-diagram.md`, `docs/flowchart.html` and `validation.py` are hand-synced with it: if you change the schema, update them and tell me.

## Commands

Load the schema:

```
cmd /c "mysql -u root -p < backend\schema.sql"
```

PowerShell has no `<`, hence `cmd /c`. `mysql` is not on the PATH on my machine: use `cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < backend\schema.sql'`, or the MySQL 8.0 Command Line Client with `SOURCE C:/dev/vendor-onboarding-portal/backend/schema.sql;`. In bash: `mysql -u root -p < backend/schema.sql`.

> **WARNING:** `schema.sql` starts with `DROP TABLE IF EXISTS documents; DROP TABLE IF EXISTS vendors;`. Re-running it **wipes all data**. Never run it without asking me.

Run the tests (from `backend/`):

```
cd backend
python -m venv .venv
.venv\Scripts\activate          # bash: source .venv/bin/activate
pip install -r requirements-dev.txt
python -m pytest -v
```

Run the API (from `backend/`): `python -m uvicorn app.main:app --reload`, then http://127.0.0.1:8000/docs.

Frontend (from `frontend/`; Node 24, npm 11):

```
npm install        # first time, or after package.json changes
npm run dev        # http://localhost:5173 (the backend must be running on :8000)
npm test           # Vitest, no backend needed (fetch is mocked)
npm run build
npm run lint       # oxlint
```

- `npm run preview` serves on port 4173, which the backend's CORS setting does not allow; use `npm run dev`.
- Windows quirk: if Vitest fails every file with "failed to find the current suite", the terminal opened the folder as `C:\...`; open it as `c:\...` (lowercase drive) and rerun.
- QA's frontend tests are named `*.qa.test.js(x)` (also `*.qa2.test.*`, `*.qa3.test.*`); developers never edit them, the same rule as `*_qa.py`.

## Decisions already made (do not change without asking)

**Data rules**
- Deleted vendors' email, PAN and GST number **still block** re-registration (plain `UNIQUE`, covers soft-deleted rows).
- GST number is unique but optional (`NULL` can repeat).
- One file per document type per vendor: `UNIQUE(vendor_id, doc_type)`. Types: `PAN_CARD`, `GST_CERTIFICATE`, `CANCELLED_CHEQUE`.
- Default status is `Active`.
- No cross-check between the GSTIN and the PAN.

**Validation** (implemented in `backend/app/validation.py`)
- Order: sanitize first (strip HTML, trim, uppercase PAN/GST), then validate.
- Phone: strip all spaces and one leading `+91`, then exactly 10 digits starting 6 to 9. Dashes are rejected, not stripped.
- Pincode: 6 digits, cannot start with 0.
- Email: regex `EMAIL_RE` in `validation.py` (practical, not full RFC).
- Category and status matched case-insensitively, stored in official spelling.
- Empty GST becomes `NULL`.
- Updates are full-field only (no partial PATCH).
- A GST certificate uploaded without a GST number is rejected (field error on `gst_certificate`), not stored.

**API responses**
- Every 422 has one shape: `{"errors": {field: message}}`, including FastAPI's own form errors, so the React form can show each message next to its field.
- Duplicates (email, PAN, GST, also when held by a soft-deleted vendor) are 422 field errors, not 409. A race that hits a unique index gives the same field error.
- Responses never include `file_path`, `is_deleted` or `deleted_at`.

**Delete and files**
- Soft delete sets `is_deleted = TRUE` and `deleted_at`. Every normal query filters `is_deleted = FALSE`.
- Soft delete **keeps** the vendor's files and document rows. The confirm dialog needs no "files will be deleted" warning.
- Files are removed only by an edit: a replaced document loses its old file, and clearing the GST number deletes the GST certificate (file + row).
- A deleted vendor's documents stay on disk but are not served.
- `DELETE /vendors/{id}` returns 204 with no body; deleting a missing or already-deleted vendor is 404.

**Edit rules** (`PUT /vendors/{id}`, decided 2026-12-22)
- Every field is sent; each uploaded file replaces that document type or adds it.
- GST number newly added **or changed** to a different number: a new GST certificate is required in the same request. Same number: the certificate on file counts. Cleared: the certificate's row and file are removed.
- PAN number changed: a new PAN card copy is required. Unchanged (case or spaces only): optional.
- Duplicates are checked against other vendors only, deleted ones included; a vendor's own email in another case is fine.
- Old files are deleted only after the commit. If that deletion fails, the edit still succeeds (a stray file is the known limit).
- The same document replaced twice in one second gets a field error "Please try again in a moment." and nothing changes.
- The vendor is read back just before the commit, so a saved edit always answers 200 with what was saved.
- Create and edit retry once on a MySQL deadlock (1213) or lock wait timeout (1205); a second one in a row is still a 500.
- Edit locks the vendor row (`FOR UPDATE`) but reads its document rows without a lock. This assumes a fresh transaction per request, which holds because the API opens one connection per request. Keep it that way.

**List page**
- 10 per page, newest first. Search by name or email; filter by category and status.
- Search is "contains" and ignores case **and accents** (`cafe` finds "Café"), from the `utf8mb4_0900_ai_ci` collation. Decided 2026-12-22: keep it. `%`, `_` and `\` in a search match literally.
- Errors: a bad `page`, `category`, `status` or a search over 100 characters is a 422 field error; a page past the end returns `items: []`. A missing or deleted vendor or document is 404 `{"error": "... not found."}`.

**Audit log** (T8b, decided 2026-12-24)
- One Audit log page for all vendors (deletes included), not a per-vendor history.
- Create, edit and delete write their row in the same transaction as the change. An edit logs only the fields that changed (old and new) and the documents added, replaced or removed; an edit that changes nothing writes no row. Never file paths.
- "Who" is the signed-in admin's username. Rows written before the login (T8c) say `admin`.
- The page lists changes in form order (MySQL re-sorts JSON keys).

**Admin login** (T8c, decided 2026-12-24 and 2026-12-28)
- A random session token in an HttpOnly, SameSite=Lax cookie `vp_session`, 8 hours. The `sessions` table stores only its SHA-256, so logging out really ends it. `Secure` is set by `COOKIE_SECURE` in `.env` (false for local http).
- Passwords are stored only as scrypt hashes. A wrong name and a wrong password give the same 401 "Wrong username or password." in about the same time. No lock-out after many tries (known limit).
- Usernames: letters, digits, dot, underscore or dash only. Anything else at `/login` is a 422 with that message, before the database is asked, and the login page checks the same rule (the case-insensitive collation would otherwise let `ádmin1` match `admin1`).
- Every route depends on `require_admin` (401 `{"error": "Please sign in."}`) except `/login` and `/logout`. `/docs` stays open.
- Admins are made only with `python -m app.create_admin`; there is no sign-up page. Agents never run it against `vendor_portal`.
- Tests: a conftest override signs every test in as `admin`, except tests marked `real_login`.
- Frontend: `credentials: 'include'` on every fetch; a 401 mid-use shows "Your session ended. Please sign in again."; if `/me` fails, a "Try again" button; `next` is used only when it is a path on this site.
- Page and API must use the same host name (`localhost`), or the browser drops the cookie.

**Backend design**
- Insert the vendor inside a transaction **before** saving files (the filename needs the vendor id: `vendorId_docType_timestamp.ext`). On failure: roll back and delete any newly written files.
- When replacing a document, delete the old file **only after** the commit succeeds.
- Files live on disk in an uploads folder (git-ignored); the DB stores the path relative to it.
- Files are served through the server by **document id**, never by a raw path.
- File checks: PDF/JPG/PNG by real MIME type (not extension), max 2 MB.

**Rules the backend must enforce (the DB cannot)**
- Every vendor has a PAN card document.
- GST number entered means GST certificate required.
- File cleanup on replace and on GST cleared (not on vendor delete).
- Uniqueness check before insert for friendly errors (the DB index is the final guard).

## Mentor's answers (2026-12-22)

1. **FastAPI** is approved as the backend.
2. **GST number is unique.** No two vendors can share one, any number of vendors can leave it empty, and a deleted vendor's number stays blocked.
3. **Category is required**, shown as a dropdown.
4. **Deleting a vendor keeps its files.** Only the `is_deleted` flag (and `deleted_at`) change. Old files are removed only when an edit replaces them. This **differs from spec section 4**, which says to remove files when a vendor is deleted. The mentor's answer wins. Be ready to explain it in the demo.
5. The repo can be **public**.
6. Address and city lengths (255 and 100) are fine.

If a new question comes up, list it here instead of deciding it.

**Open question (2026-12-24), for the CSV bulk import (T8d):** every vendor must have a PAN card file, but a CSV row cannot carry a file. Which should it be?
(a) Imported vendors are saved without documents and shown as "PAN card missing" until one is uploaded through Edit.
(b) The import also takes a ZIP of files named by PAN number.
(c) Skip the import feature.

## Status (2026-12-28)

Done and merged: repo skeleton, `schema.sql`, `validation.py` + tests, ER diagram, flowchart, this file, GST number unique in the schema, agent team (PR 7), file handling `app/files.py` (PR 8). Local database has the unique GST key (checked 2026-12-22).
Backend complete: create (PR 9), list/detail/document view and download (PR 10), edit and soft delete (T5 PR). All six endpoints are in the Postman collection and `backend/README.md`.
**MySQL setup:** the app logs in as `vendor_app` (rows only on `vendor_portal`, full rights on `vendor_portal_test`). Settings live in the git-ignored `backend/.env`; agents point `VENDOR_PORTAL_ENV_FILE` at it and never print it. Database tests run only against `vendor_portal_test` and are skipped if MySQL is unreachable.
Frontend: split into T6a-T6f. T6a (setup + vendor list) merged (PR 12), T6b (create form) merged (PR 13), T6c (detail page) merged (PR 15), T6e (simpler script/style matcher) merged (PR 16). T6d (edit form) merged (PR 17). T6f (delete with a React confirmation panel) merged (PR 18). **Every required feature is built.**
Delete (decided 2026-12-23): after a delete the app goes to the plain list with `replace`, so Back skips the deleted vendor; the list's search and filters are not kept (Back restores them).
Edit page: `validateEditFiles` in `validation.js` copies `check_edit_files` in `vendors.py`; keep them in sync like the create rules. Clearing the GST number shows the note "Saving will delete the GST certificate on file." (decided 2026-12-23).
Detail page: only all-digit ids are sent to the server; anything else shows "Vendor not found" without a request. "Vendor created." shows once and is cleared from the history entry (decided 2026-12-23).
`frontend/src/validation.js` is a hand-made copy of `validation.py`: if a rule or message changes in one, change the other and its tests. One accepted exception (decided 2026-12-23, T6e): the `<script>`/`<style>` matcher uses JavaScript's own case and space rules, so crafted input with rare Unicode (İ ı ſ, non-English letters or digits right after the tag name, rare spaces before `>`) can be cleaned differently in the browser; the server stays the final check.
T7 (README, `frontend/README.md`, the discussion doc, `docs/demo-script.md`) in the T7 PR. Next: I take the 7 screenshots (names in `docs/demo-script.md`) for a small follow-up PR, and practise the demo. See `docs/board.md`.
Bonus: T8a (CSV export) merged (PR 21). T8b (audit log) merged (PR 22); `audit_log` added to `vendor_portal` with `add_audit_log.sql` (checked 2026-12-24). The `Object.hasOwn` label fix for the VendorForm error summary merged (PR 23). T8c (admin login) in its PR; after merging, I run `add_auth_tables.sql` as root, then `.venv\Scripts\python -m app.create_admin` from `backend`. Bonus order T8a → T8b audit log → T8c login → T8d import (waits on the mentor question). CSV only, no Excel (decided 2026-12-24).
