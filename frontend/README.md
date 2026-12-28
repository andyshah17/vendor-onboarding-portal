# Frontend

React app for the Vendor Onboarding Portal, built with [Vite](https://vite.dev/).
Plain JavaScript and plain CSS; it talks to the FastAPI backend with the
browser's built-in `fetch`.

Pages:

| Address | Page |
|---------|------|
| `/login` | Sign in: username and password. Signed in already, it goes on to the list |
| `/` | Goes to `/vendors` |
| `/vendors` | Vendor list: search, category/status filters, 10 per page, Export CSV of the vendors shown |
| `/vendors/new` | Add vendor: the form with its documents |
| `/vendors/:id` | Vendor details: view or download each document, Edit, Delete (with a confirmation panel) |
| `/vendors/:id/edit` | Edit vendor: the same form, filled in; documents left empty are kept |
| `/audit-log` | Audit log: every vendor created, edited or deleted, newest first, 20 per page; an edit shows each changed field (old → new) and document |
| anything else | Page not found |

The list keeps its search, filters and page in the address bar
(`/vendors?search=acme&category=IT&page=2`), so Back, refresh and copied
links show the same list. The audit log keeps its page there too
(`/audit-log?page=2`). The header links to both.

Every page needs a signed-in admin. On start the app asks the backend
(`GET /me`) who is signed in. Signed out, any address goes to
`/login?next=<that address>` and comes back there after signing in (only
to addresses inside the app). The session is an HttpOnly cookie set by the
backend, valid 8 hours; when it ends, the next request sends the admin to
the sign-in page with "Your session ended. Please sign in again." The
header shows "Signed in as <name>" and a Log out button. Add an admin with
`python -m app.create_admin` (see `backend/README.md`).

Known limit: View, Download and Export CSV are plain links. If the session
has ended, they open the backend's `{"error": "Please sign in."}` answer
instead of the sign-in page.

## Install

Needs Node 24 (npm 11). From `frontend/`:

PowerShell:

```powershell
cd frontend
npm install
```

## Run

The backend must be running on http://localhost:8000 first (see
`backend/README.md`). Then, from `frontend/`:

```powershell
npm run dev
```

Open http://localhost:5173. The backend only accepts browser requests from
this address (its `FRONTEND_ORIGIN` setting), so keep Vite's default port.

If PowerShell says running scripts is disabled, use `npm.cmd` in place of
`npm` (for example `npm.cmd run dev`).

If the list says "Could not reach the server. Is the backend running?",
start the backend and refresh.

### Backend at another address

Set `VITE_API_URL` before starting Vite. PowerShell:

```powershell
$env:VITE_API_URL = "http://localhost:9000"
npm run dev
```

bash: `VITE_API_URL=http://localhost:9000 npm run dev`. A
`frontend/.env.local` file with `VITE_API_URL=...` works too (git-ignored).

## Test

```powershell
npm test
```

Runs every `*.test.js(x)` file once with Vitest and React Testing Library.
`fetch` is replaced by a fake in the tests, so the backend does not need to
be running.

## Build

```powershell
npm run build      # writes the production files to dist/ (git-ignored)
npm run preview    # serves dist/ on http://localhost:4173 to try it
```

Note: `npm run preview` uses port 4173, which the backend's CORS setting
does not allow by default; use `npm run dev` for day-to-day work.

## Layout

```
src/
  main.jsx            starts React inside the router
  App.jsx             header, sign-in check and redirects, the list of routes
  api.js              every backend call; turns errors into one shape
  nextPath.js         where to go after signing in (only inside the app)
  validation.js       browser copy of backend/app/validation.py (keep in sync)
  choices.js          category and status lists (same as validation.py)
  format.js           date, date-and-time and count formatting
  labels.js           field and document names, shared by the pages
  ErrorBoundary.jsx   shows a message instead of a blank page on a crash
  index.css           the one stylesheet
  components/
    VendorForm.jsx    the vendor form, shared by create and edit
    StatusBadge.jsx   the Active/Inactive label
    Pagination.jsx    Prev / Page 2 of 5 / Next, for the list and the audit log
  pages/
    VendorListPage.jsx
    VendorCreatePage.jsx
    VendorDetailPage.jsx
    VendorEditPage.jsx
    AuditLogPage.jsx
    LoginPage.jsx
    Placeholders.jsx  "page not found"
  test/               test setup and the fake-fetch helpers

Tests sit next to the file they test. `*.qa.test.js(x)` (and `.qa2`,
`.qa3`, ...) are the QA tester's; `*.test.js(x)` are the developer's.
```
