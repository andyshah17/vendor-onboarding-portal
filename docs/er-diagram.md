# ER diagram

Database design for the Vendor Onboarding Portal, drawn from [`backend/schema.sql`](../backend/schema.sql).
If the two ever disagree, `schema.sql` is the truth and this page needs updating.

Static exports of the diagram: [PNG](er-diagram.png) · [SVG](er-diagram.svg). They do not show the `audit_log`, `admins` and `sessions` tables yet (added 2026-12-24); regenerate them with the commands at the end of this page.

```mermaid
erDiagram
    vendors ||--o{ documents : "owns (0 to 3)"
    vendors ||--o{ audit_log : "has history"
    admins ||--o{ sessions : "signed in as"

    vendors {
        INT_UNSIGNED id PK "AUTO_INCREMENT"
        VARCHAR(100) name "NOT NULL, 3-100 chars"
        VARCHAR(254) email UK "NOT NULL, uq_vendors_email"
        CHAR(10) phone "NOT NULL, 10 digits, starts 6-9"
        CHAR(10) pan_number UK "NOT NULL, ABCDE1234F, uq_vendors_pan"
        CHAR(15) gst_number UK "NULL allowed, GSTIN format, uq_vendors_gst"
        ENUM category "NOT NULL: IT, Logistics, Manufacturing, Services"
        VARCHAR(255) address "NOT NULL, not blank"
        VARCHAR(100) city "NOT NULL, not blank"
        CHAR(6) pincode "NOT NULL, 6 digits, not starting 0"
        ENUM status "NOT NULL: Active, Inactive. Default Active"
        BOOLEAN is_deleted "NOT NULL, default FALSE (soft delete)"
        DATETIME deleted_at "NULL, set together with is_deleted"
        DATETIME created_at "NOT NULL, default CURRENT_TIMESTAMP"
        DATETIME updated_at "NOT NULL, ON UPDATE CURRENT_TIMESTAMP"
    }

    documents {
        INT_UNSIGNED id PK "AUTO_INCREMENT"
        INT_UNSIGNED vendor_id FK,UK "NOT NULL, refs vendors.id, CASCADE. UK with doc_type"
        ENUM doc_type UK "NOT NULL: PAN_CARD, GST_CERTIFICATE, CANCELLED_CHEQUE. UK with vendor_id"
        VARCHAR(255) file_path UK "NOT NULL, unique on its own, relative to uploads folder"
        DATETIME uploaded_at "NOT NULL, default CURRENT_TIMESTAMP"
    }

    audit_log {
        INT_UNSIGNED id PK "AUTO_INCREMENT"
        INT_UNSIGNED vendor_id FK "NOT NULL, refs vendors.id, CASCADE"
        ENUM action "NOT NULL: CREATE, UPDATE, DELETE"
        VARCHAR(100) changed_by "NOT NULL, default admin (until login)"
        JSON changes "NULL; for an edit: changed fields old/new, documents"
        DATETIME changed_at "NOT NULL, default CURRENT_TIMESTAMP"
    }

    admins {
        INT_UNSIGNED id PK "AUTO_INCREMENT"
        VARCHAR(50) username UK "NOT NULL, 3-50 chars, case-insensitive, uq_admins_username"
        VARCHAR(255) password_hash "NOT NULL, scrypt hash with its own salt, never the password"
        DATETIME created_at "NOT NULL, default CURRENT_TIMESTAMP"
    }

    sessions {
        CHAR(64) token_hash PK "SHA-256 of the cookie's token, never the token"
        INT_UNSIGNED admin_id FK "NOT NULL, refs admins.id, CASCADE"
        DATETIME expires_at "NOT NULL, 8 hours after signing in"
        DATETIME created_at "NOT NULL, default CURRENT_TIMESTAMP"
    }
```

## How to read it

- **PK** primary key, **FK** foreign key, **UK** part of a unique key.
- `INT_UNSIGNED` means `INT UNSIGNED` (Mermaid does not allow a space inside a type name).
- `ENUM` columns list their allowed values in the last column.
- The line between the tables is crow's foot notation: one vendor (two bars) owns zero or more documents (circle + fork).

## Keys and constraints

| Table | Key | Columns | What it enforces |
|-------|-----|---------|------------------|
| vendors | `PRIMARY KEY` | `id` | One row per vendor |
| vendors | `uq_vendors_email` | `email` | No two vendors share an email. Covers soft-deleted rows too, and is case-insensitive (collation `utf8mb4_0900_ai_ci`) |
| vendors | `uq_vendors_pan` | `pan_number` | No two vendors share a PAN. Covers soft-deleted rows too |
| vendors | `uq_vendors_gst` | `gst_number` | No two vendors share a GST number. Covers soft-deleted rows too. Any number of vendors can have none (`NULL`) |
| vendors | `idx_vendors_list` (plain index, not unique) | `is_deleted, created_at` | Speeds up the "not deleted, newest first" list |
| documents | `PRIMARY KEY` | `id` | One row per uploaded file |
| documents | `uq_documents_vendor_type` | `vendor_id, doc_type` | One file per document type per vendor, so at most 3 documents per vendor |
| documents | `uq_documents_file_path` | `file_path` | Two rows never point at the same file |
| documents | `fk_documents_vendor` | `vendor_id` → `vendors.id` | `ON DELETE CASCADE`, `ON UPDATE RESTRICT` |
| audit_log | `PRIMARY KEY` | `id` | One row per change |
| audit_log | `ix_audit_log_changed` (plain index) | `changed_at, id` | Speeds up the newest-first log page |
| audit_log | `fk_audit_log_vendor` | `vendor_id` → `vendors.id` | `ON DELETE CASCADE`, `ON UPDATE RESTRICT` |
| admins | `PRIMARY KEY` | `id` | One row per admin |
| admins | `uq_admins_username` | `username` | No two admins share a name, ignoring case |
| sessions | `PRIMARY KEY` | `token_hash` | One row per signed-in browser |
| sessions | `fk_sessions_admin` | `admin_id` → `admins.id` | `ON DELETE CASCADE` (deleting an admin signs them out everywhere), `ON UPDATE RESTRICT` |

The CHECK constraints (name length, phone, PAN, GSTIN, pincode, email shape, non-blank address/city, soft-delete consistency) are listed and explained in `schema.sql`.

## Relationship: vendors 1 to many documents

- A vendor can have 0 to 3 document rows: `PAN_CARD`, `GST_CERTIFICATE`, `CANCELLED_CHEQUE`, at most one of each.
- The diagram shows "zero or more" because that is all the database enforces. "Every vendor has a PAN card" and "a GST number needs a GST certificate" are backend rules (the database cannot check a rule across two tables).
- Soft-deleting a vendor keeps the `vendors` row. The vendor's document rows and files are kept too, but no longer served. `ON DELETE CASCADE` only fires if a vendor row is ever hard-deleted.

## Relationship: vendors 1 to many audit_log rows

- Every change to a vendor adds one row: `CREATE` when it is registered, `UPDATE` for an edit that changed something, `DELETE` for a soft delete.
- The row is written in the same transaction as the change, so a failed change leaves no row.
- `changes` holds, for an edit, only the fields that changed (old and new value) and the documents added, replaced or removed. It never holds file paths.
- Soft delete keeps the vendor row, so its history stays. Vendors registered before the table existed have no `CREATE` row.

## Relationship: admins 1 to many sessions

- Signing in adds a `sessions` row; signing out deletes it, so the session ends at once. A row past `expires_at` is refused.
- The browser's cookie holds a random token; the table holds only its SHA-256 hash, so a copy of the table cannot be used to sign in.
- `admins` and `sessions` are not linked to the vendor tables. The audit log's `changed_by` holds the admin's username as text, so a log row keeps its name even if that admin is removed later.
- Admins are added with `python -m app.create_admin`; there is no sign-up page.

## Regenerating the PNG and SVG

Copy the Mermaid block above into a file such as `er.mmd`, then:

```bash
npx @mermaid-js/mermaid-cli -i er.mmd -o docs/er-diagram.svg -b white
npx @mermaid-js/mermaid-cli -i er.mmd -o docs/er-diagram.png -b white -s 2
```
