# Frontend

React app for the Vendor Onboarding Portal, built with [Vite](https://vite.dev/).
Plain JavaScript and plain CSS; it talks to the FastAPI backend with the
browser's built-in `fetch`.

Pages so far:

| Address | Page |
|---------|------|
| `/` | Goes to `/vendors` |
| `/vendors` | Vendor list: search, category/status filters, 10 per page |
| `/vendors/new` | Placeholder (form comes in T6b) |
| `/vendors/:id` | Placeholder (details come in T6c) |

The list keeps its search, filters and page in the address bar
(`/vendors?search=acme&category=IT&page=2`), so Back, refresh and copied
links show the same list.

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
  App.jsx             header and the list of routes
  api.js              every backend call; turns errors into one shape
  choices.js          category and status lists (same as validation.py)
  format.js           date and count formatting
  index.css           the one stylesheet
  pages/
    VendorListPage.jsx
    Placeholders.jsx  "coming soon" and "page not found"
  test/               test setup and the fake-fetch helpers
```
