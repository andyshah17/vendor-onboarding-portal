# Backend

FastAPI application (approved by the mentor). The rules live in plain-Python
modules (`app/validation.py`, `app/files.py`, `app/vendors.py`, `app/audit.py`,
`app/auth.py`, `app/accounts.py`); `app/main.py` only turns HTTP requests into
calls to them.

## Validation

`app/validation.py` sanitizes and validates vendor input. It is plain
Python (no framework), so the API and a future CSV import can share it.

```python
from app.validation import validate_vendor
clean, errors = validate_vendor(data)   # errors = {"field": "message"}
```

## Running the tests

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements-dev.txt
python -m pytest -v
```

## Running the API

1. Create `backend/.env` from the example and fill in your MySQL login.
   `.env` is git-ignored; never commit it.

   PowerShell:

   ```powershell
   cd backend
   Copy-Item .env.example .env
   notepad .env
   ```

   bash:

   ```bash
   cd backend
   cp .env.example .env
   ```

2. Install and start the server from `backend/`:

   PowerShell:

   ```powershell
   .venv\Scripts\activate
   pip install -r requirements.txt
   uvicorn app.main:app --reload
   ```

   bash:

   ```bash
   source .venv/bin/activate
   pip install -r requirements.txt
   uvicorn app.main:app --reload
   ```

The API is then at http://localhost:8000 (interactive docs at
http://localhost:8000/docs). Uploaded files go to `backend/uploads/`
(git-ignored) unless `UPLOAD_DIR` says otherwise.

To use a settings file somewhere else, set `VENDOR_PORTAL_ENV_FILE` to its
path. Real environment variables override values from the file.

Postman: import `postman/vendor-portal.postman_collection.json`. The
`baseUrl` variable defaults to `http://localhost:8000`; set `vendorId` and
`documentId` to ids returned by Create vendor. Run **Log in** first (with an
admin made as in "Admin login" below): Postman keeps the session cookie and
sends it with every other request.

## Endpoints

Every endpoint except `POST /login` and `POST /logout` needs a signed-in
admin (see "Admin login"). Signed out, they answer 401
`{"error": "Please sign in."}`.

| Method and path | What it does |
|-----------------|--------------|
| `POST /login` | Sign in with JSON `{"username", "password"}`. 200 `{"username"}` + the session cookie, 401 wrong name or password, 422 a blank field. |
| `POST /logout` | Sign out: ends the session and clears the cookie. Always 204. |
| `GET /me` | 200 `{"username"}` of the signed-in admin, or 401. |
| `POST /vendors` | Register a vendor with its documents (multipart form). 201 + vendor, or 422 field errors. |
| `GET /vendors?page=&search=&category=&status=` | Non-deleted vendors, 10 per page, newest first; search by part of name or email. 422 for a bad parameter. |
| `GET /vendors/export?search=&category=&status=` | Every matching vendor as a `vendors.csv` download (same filters and order as the list, no pages). 422 for a bad parameter. |
| `GET /vendors/{id}` | One vendor with its documents. 404 if missing or deleted. |
| `GET /documents/{id}` | The document's file, shown inline; add `?download=1` to save it instead. 404 if missing, its vendor is deleted, or the file is gone. |
| `PUT /vendors/{id}` | Full update (same multipart form as create; files optional). 200 + vendor, 422 field errors, 404 if missing or deleted. |
| `DELETE /vendors/{id}` | Soft delete. 204 with no body; 404 if missing or already deleted. |
| `GET /audit-log?page=` | Every create, edit and delete, 20 per page, newest first. 422 for a bad page. |

Edit rules:

- Every text field is sent each time (no partial update). A file left
  empty keeps the current document; a file sent replaces it.
- A changed PAN number needs a new PAN card, and a new or changed GST
  number needs a new GST certificate, in the same request.
- Clearing the GST number removes the GST certificate (row and file).
- Replaced files are deleted only after the change is committed. If that
  delete fails, the edit still succeeds and the old file stays on disk.
- Soft delete keeps the vendor's files and document rows; they are just
  no longer listed or served. Its email, PAN and GST number stay taken.

CSV export:

- Columns: ID, Name, Email, Phone, PAN number, GST number, Category,
  Address, City, Pincode, Status, Created at, Updated at. An empty GST
  number is an empty cell; dates are the same ISO text as the API.
- The file starts with a UTF-8 byte order mark so Excel shows accents
  (e.g. "Café") correctly.
- A cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return
  gets a leading `'`, so Excel shows it as text instead of running it
  as a formula.

Audit log:

- Each create, edit and delete adds one row to the `audit_log` table, in
  the same transaction as the change: a change that fails leaves no row.
- An edit records only what changed: the fields with their old and new
  value, and each document "added", "replaced" or "removed". An edit
  that changes nothing adds no row. Create and delete rows have
  `changes: null`.
- `changed_by` is the username of the signed-in admin who made the
  change. Rows written before the login existed say `"admin"`.
- Deleted vendors' rows stay in the log, with the vendor's name.
- The log never holds file paths.

Adding the audit log table to a database that already has data: run
`add_audit_log.sql` once, as root (the app's own MySQL user cannot
create tables). It only creates `audit_log` and drops nothing. From the
project folder, in PowerShell:

```powershell
cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < backend\add_audit_log.sql'
```

bash:

```bash
mysql -u root -p < backend/add_audit_log.sql
```

Do not run `schema.sql` for this: it drops every table first.

## Admin login

There is no sign-up page. Create an admin with a command, from `backend/`
(it uses the same `.env` as the API, so the admin goes into `vendor_portal`;
the app's own MySQL user may add rows there, so no root login is needed):

```powershell
.venv\Scripts\activate
python -m app.create_admin
```

It asks for a username and the password twice (nothing is shown while you
type the password). Usernames are 3-50 characters: letters, digits, dot,
underscore or dash. Case does not matter when signing in ("Angad" and
"angad" are the same admin). Passwords are 8-128 characters.

How the login works:

- `POST /login` checks the password against its stored scrypt hash (the
  password itself is never stored). A wrong username and a wrong password
  get the same answer, `401 {"error": "Wrong username or password."}`, and
  take about the same time, so the answer does not reveal which names exist.
- On success the API sets a cookie `vp_session` holding a random token:
  HttpOnly (page scripts cannot read it), SameSite=Lax (other sites cannot
  send it with their forms), Path=/, and it lasts 8 hours. Set
  `COOKIE_SECURE=true` in `.env` on a server that uses https; keep it
  `false` locally (plain http).
- The `sessions` table stores only a SHA-256 hash of the token, so a copy
  of the table cannot be used to sign in. Expired sessions are removed
  whenever someone signs in.
- `POST /logout` deletes the session on the server, so the old cookie
  stops working at once.
- A username with any character other than letters, digits, dot,
  underscore or dash gets 422 "Username can only contain letters, digits,
  dot, underscore or dash." at login, before the database is asked.
- Open the page and the API with the same host name: `localhost` for both
  (the default). With the page on `localhost:5173` and the API on
  `127.0.0.1:8000`, the browser does not send the cookie back, and you are
  sent straight back to the login page.
- Known limit: there is no lock-out or slow-down after many wrong
  passwords. scrypt makes each guess slow, but a long password is still
  the real protection.

Adding the login tables to a database that already has data: run
`add_auth_tables.sql` once, as root. It only creates `admins` and
`sessions` and drops nothing. From the project folder, in PowerShell:

```powershell
cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < backend\add_auth_tables.sql'
```

bash:

```bash
mysql -u root -p < backend/add_auth_tables.sql
```

Then create your admin as above. Do not run `schema.sql` for this: it
drops every table first.

## Errors

422 is always `{"errors": {field: message}}`, 404 is `{"error": message}`,
401 (signed out, or a wrong login) is `{"error": message}` too.
Responses never contain file paths or the `is_deleted` / `deleted_at`
columns.

## Tests need MySQL

The MySQL tests (`test_vendors*.py`, `test_api_*.py`, `test_audit_db.py`,
`test_audit_api.py`, `test_accounts.py`, `test_login.py`) use a separate database, `vendor_portal_test` (the
`TEST_DB_NAME` setting). They rebuild
its tables from `schema.sql` at the start of each run and empty them
between tests, so they never touch `vendor_portal`. As a safety check, the
run stops if `TEST_DB_NAME` does not end in `_test`.

The test database must exist, and the `.env` login needs full rights on it:

```sql
CREATE DATABASE IF NOT EXISTS vendor_portal_test
    CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
```

If there is no `.env` file or MySQL is not reachable, those tests are
**skipped** and the plain-Python tests still run.

Signing in during tests: `conftest.py` makes every test "signed in" as
`admin`, so the vendor tests do not each have to log in. Tests marked
`@pytest.mark.real_login` (`test_login.py`, `test_accounts.py`) use the
real cookie check instead.
