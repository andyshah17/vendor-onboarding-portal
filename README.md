# Vendor Onboarding Portal

A web app where an admin registers vendors, uploads their documents, searches the vendor list, edits vendors and removes them. Every input is checked in the browser and again on the server before anything is saved.

Built as an internship assignment (21–23 December 2026) by Angad, with a team of Claude Code agents (see [How it was built](#how-it-was-built)).

![Vendor list](docs/screenshots/01-vendor-list.png)

## Features

- [x] **Create** a vendor with its documents (PAN card, GST certificate, cancelled cheque) in one form
- [x] **List** vendors: 10 per page, newest first, search by name or email, filter by category and status
- [x] **View** a vendor with all its details, and view or download each document
- [x] **Edit** a vendor, and replace or add documents
- [x] **Delete** a vendor (soft delete) after a confirmation
- [x] **Export** the vendors shown (with their search and filters) to a CSV file that opens in Excel
- [x] **Audit log**: every vendor created, edited or deleted, with who, when and what changed (old → new)
- [x] **Admin login**: every page and every API call needs a signed-in admin
- [x] **Validation** in the browser and on the server, with an error next to each field
- [x] **Files**: PDF, JPG or PNG only (checked by content, not by name), 2 MB at most, renamed to `vendorId_docType_timestamp.ext`

## Tech stack

| Layer | Choice |
|-------|--------|
| Frontend | React 19 with Vite, plain JavaScript and plain CSS, React Router, the browser's `fetch`. Tests: Vitest and React Testing Library |
| Backend | Python with FastAPI, PyMySQL with plain SQL. Tests: pytest |
| Database | MySQL 8.0.16 or newer (needed for the `CHECK` constraints) |

No UI library and no TypeScript, on purpose: the code should be easy to read and change.

## Project structure

```
backend/
  schema.sql            the database (source of truth)
  add_audit_log.sql     adds the audit_log table to an existing database
  add_auth_tables.sql   adds the admins and sessions tables to an existing database
  app/
    main.py             the HTTP routes
    vendors.py          create, list, read, edit, delete
    validation.py       cleans and checks vendor input
    files.py            file type and size checks, naming, saving
    audit.py            the audit log: what changed, writing and reading it
    auth.py             password hashing, session tokens, username rules
    accounts.py         admins and sessions in the database
    create_admin.py     command to create an admin
  tests/                pytest tests
  postman/              Postman collection for every endpoint
frontend/
  src/
    api.js              every call to the backend
    validation.js       the browser copy of validation.py
    labels.js           the names shown for fields and document types
    components/         VendorForm (create and edit), StatusBadge, Pagination
    nextPath.js         where to go after signing in (only pages on this site)
    pages/              login, list, create, detail, edit and audit log pages
docs/
  er-diagram.md         database design (also .png and .svg)
  flowchart.html        every flow and rule; open it in a browser
  demo-script.md        the 5–10 minute walkthrough
  vendor-portal-discussion.md   decisions and why they were made
  screenshots/
```

## Setup

You need Git, Python 3.10 or newer (built with 3.14), Node.js 24 (npm 11) and MySQL 8.0.16 or newer. The commands below are for Windows PowerShell.

### 1. Get the code

```powershell
git clone https://github.com/andyshah17/vendor-onboarding-portal.git
cd vendor-onboarding-portal
```

### 2. Create the database

> **Warning:** `schema.sql` drops its tables before creating them. Running it again erases all vendor data.

```powershell
cmd /c "mysql -u root -p < backend\schema.sql"
```

(PowerShell has no `<` for feeding a file to a program, so `cmd /c` runs that one line in the classic Command Prompt.)

If `mysql` is not recognised, it is not on your PATH. Use its full path instead (single quotes outside, double quotes around the path; change `8.0` if your version differs):

```powershell
cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < backend\schema.sql'
```

Or open **MySQL 8.0 Command Line Client** from the Start menu and run `SOURCE C:/path/to/vendor-onboarding-portal/backend/schema.sql;` (forward slashes).

This creates the `vendor_portal` database with the tables `vendors`, `documents`, `audit_log`, `admins` and `sessions`.

> **Already have a database from before the audit log (24 Dec 2026)?** Don't re-run `schema.sql`. Add only the new table, as root; this drops nothing:
>
> ```powershell
> cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < backend\add_audit_log.sql'
> ```
>
> **From before the admin login (28 Dec 2026)?** Add the login tables the same way; this also drops nothing:
>
> ```powershell
> cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < backend\add_auth_tables.sql'
> ```

Then, in the MySQL command line client (as root), create a login for the app and a database for the tests. Pick your own password:

```sql
CREATE USER 'vendor_app'@'localhost' IDENTIFIED BY 'choose-a-password';
GRANT SELECT, INSERT, UPDATE, DELETE ON vendor_portal.* TO 'vendor_app'@'localhost';
CREATE DATABASE IF NOT EXISTS vendor_portal_test CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
GRANT ALL PRIVILEGES ON vendor_portal_test.* TO 'vendor_app'@'localhost';
```

The app can only read and write rows in `vendor_portal`. The tests rebuild the tables in `vendor_portal_test`, so they never touch your real data.

### 3. Start the backend

```powershell
cd backend
Copy-Item .env.example .env
notepad .env                      # set DB_PASSWORD to the password above
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements-dev.txt
.venv\Scripts\python -m app.create_admin       # first time only: choose your admin username and password
.venv\Scripts\python -m uvicorn app.main:app --reload
```

Calling `.venv\Scripts\python` directly uses the project's own Python (the "virtual environment") without activating it, which PowerShell often blocks.

`create_admin` asks for a username (letters, digits, dot, underscore or dash) and a password, which is not shown as you type. Without an admin, nobody can sign in.

The API runs at http://localhost:8000, with interactive docs at http://localhost:8000/docs. `.env` holds your password and is git-ignored: never commit it.

### 4. Start the frontend

In a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 and sign in with the admin you created. The backend only accepts browser requests from this address, so keep Vite's default port. Use `localhost` (not `127.0.0.1`) for both the page and the API, or the browser will not send the sign-in cookie.

> If PowerShell says running scripts is disabled, use `npm.cmd` in place of `npm` (for example `npm.cmd run dev`).

### 5. Run the tests

In a third terminal (the other two are busy running the app):

```powershell
cd backend
.venv\Scripts\python -m pytest -q   # about 1,700 tests; the MySQL ones are skipped if MySQL is unreachable

cd ..\frontend
npm test                          # about 2,800 tests; no backend needed (fetch is faked)
npm run lint
```

More detail: [`backend/README.md`](backend/README.md) and [`frontend/README.md`](frontend/README.md).

## API

| Method and path | What it does |
|-----------------|--------------|
| `POST /login` | Sign in with JSON `{"username", "password"}`; sets the session cookie |
| `POST /logout` | Sign out (204) |
| `GET /me` | The signed-in admin's username, or 401 |
| `POST /vendors` | Register a vendor with its documents (multipart form) |
| `GET /vendors?page=&search=&category=&status=` | The vendor list |
| `GET /vendors/export?search=&category=&status=` | Every matching vendor as a `vendors.csv` download |
| `GET /audit-log?page=` | The audit log, 20 per page, newest first |
| `GET /vendors/{id}` | One vendor with its documents |
| `PUT /vendors/{id}` | Edit a vendor: every field, plus any documents to replace or add |
| `DELETE /vendors/{id}` | Soft delete (204, no body) |
| `GET /documents/{id}` | View a document; add `?download=1` to download it |

Errors have one shape each: a 422 is `{"errors": {"field": "message"}}`, so the form can show each message next to its field, and a 401 or 404 is `{"error": "message"}`. Every endpoint except `/login` and `/logout` answers 401 "Please sign in." without a signed-in admin.

**Postman:** import [`backend/postman/vendor-portal.postman_collection.json`](backend/postman/vendor-portal.postman_collection.json). It has every endpoint. Full rules for each endpoint: [`backend/README.md`](backend/README.md#endpoints).

## Database design

Five tables. `vendors` and `documents`: one vendor has many documents, at most one of each type. `audit_log`: one row per create, edit or delete. `admins` and `sessions`: who can sign in, and who is signed in now.

![ER diagram](docs/er-diagram.png)

Every column, type, key and rule: [`docs/er-diagram.md`](docs/er-diagram.md). The schema itself: [`backend/schema.sql`](backend/schema.sql).

## Validation rules

Input is cleaned first, then checked: HTML tags are stripped, spaces trimmed, and PAN and GST uppercased, so ` abcde1234f ` is saved as `ABCDE1234F`.

| Field | Rule |
|-------|------|
| Vendor name | Required, 3 to 100 characters |
| Email | Required, valid format, unique (case does not matter) |
| Phone | Required. Spaces and one leading `+91` are removed, then exactly 10 digits starting with 6 to 9 |
| PAN | Required, format `ABCDE1234F`, unique |
| GST number | Optional, 15-character GSTIN format, unique when given |
| Category | Required: IT, Logistics, Manufacturing or Services |
| Address, city | Required, up to 255 and 100 characters |
| Pincode | Required, 6 digits, cannot start with 0 |
| Status | Active or Inactive, Active by default |

| Document | Rule |
|----------|------|
| PAN card copy | Required. On edit, a new one is required only when the PAN number changes |
| GST certificate | Required when a GST number is entered. On edit, a new one is required only when the GST number is new or changed |
| Cancelled cheque | Optional |

The browser runs a copy of the server's rules ([`frontend/src/validation.js`](frontend/src/validation.js)) so mistakes show before saving, but the server always checks again: the frontend can be bypassed.

## Screenshots

| | |
|---|---|
| ![Vendor list](docs/screenshots/01-vendor-list.png) **Vendor list** | ![Search and filters](docs/screenshots/02-search-filter.png) **Search and filters** |
| ![Create form with errors](docs/screenshots/03-create-errors.png) **Errors next to each field** | ![Vendor details](docs/screenshots/04-vendor-detail.png) **Vendor details and documents** |
| ![Edit with GST note](docs/screenshots/05-edit-gst-note.png) **Edit, with the GST note** | ![Delete confirmation](docs/screenshots/06-delete-confirm.png) **Delete confirmation** |
| ![Vendor deleted](docs/screenshots/07-vendor-deleted.png) **After a delete** | |

## Decisions

These were agreed with the mentor or decided during the build. The full list, with reasons, is in [`docs/vendor-portal-discussion.md`](docs/vendor-portal-discussion.md).

- **Deleting a vendor keeps its files.** The assignment says to remove them, but the mentor decided a delete only marks the vendor as deleted (`is_deleted`, `deleted_at`). Files are removed only when an edit replaces a document, or when the GST number is cleared.
- **A deleted vendor's email, PAN and GST number stay taken**, so a new vendor cannot reuse them.
- **The GST number is unique but optional:** any number of vendors can leave it empty.
- **Duplicates are field errors** (422) shown next to the field, not a separate error page.
- **Search ignores case and accents:** `cafe` finds "Café".
- **Files are served through the server by document id**, never by their path on disk.
- **After a delete, the app shows the plain vendor list**; Back returns to the filtered list.
- **Admin login uses a session cookie** (HttpOnly, 8 hours) backed by a `sessions` table, so logging out really ends the session. Passwords are stored only as scrypt hashes. Usernames allow only letters, digits, dot, underscore and dash, and the login page says so.

## How it was built

Angad made every decision and merged every pull request. The code was written with Claude Code, set up as a small team: a tech lead (the main session) plans each task and reviews the code, a backend and a frontend developer build it on their own branch, a QA tester attacks it with edge cases, and a scrum master keeps [`docs/board.md`](docs/board.md). Every task went through two approval gates (the plan, then QA's report) before a pull request. The design of that setup is in [`docs/superpowers/specs/2026-12-22-agent-team-design.md`](docs/superpowers/specs/2026-12-22-agent-team-design.md).
