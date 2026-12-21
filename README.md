# Vendor Onboarding Portal

A web app to onboard vendors: create, view, edit and delete vendor records, upload their documents, and validate their details.

> Status: project skeleton only. No application code yet.

## Tech stack

| Layer    | Choice                  |
|----------|-------------------------|
| Frontend | React                   |
| Backend  | Python (FastAPI)        |
| Database | MySQL                   |

## Project structure

```
backend/    FastAPI app (API, validation, file uploads)
frontend/   React app (forms, vendor list, document upload)
docs/       ER diagram, screenshots, design notes
```

## Features

- [ ] Create vendor
- [ ] List vendors (pagination, search/filter)
- [ ] View vendor details
- [ ] Edit vendor
- [ ] Delete vendor
- [ ] Upload vendor documents
- [ ] Field validation (frontend and backend)

## Setup

### Prerequisites

- Python 3.x
- Node.js (LTS)
- MySQL 8.x

### Database

The schema is in [`backend/schema.sql`](backend/schema.sql) (needs MySQL 8.0.16+). Load it with:

```bash
mysql -u root -p < backend/schema.sql
```

This creates the `vendor_portal` database with two tables, `vendors` and `documents`. Running it again drops both tables and all their data.

### Backend

_TODO_

### Frontend

_TODO_

## API endpoints

_TODO_

## Database design (ER diagram)

Two tables, `vendors` and `documents`: one vendor has many documents (at most one of each type).
Full diagram with every column, type, key and enum: [`docs/er-diagram.md`](docs/er-diagram.md).

![ER diagram](docs/er-diagram.png)

## Validation rules

_TODO_

## Screenshots

_TODO: add images to `docs/screenshots/` and link them here._

## Assumptions and decisions

_TODO_
