-- =====================================================================
-- Vendor Onboarding Portal: MySQL schema
-- Target: MySQL 8.0.16 or newer (CHECK constraints are only enforced
--         from 8.0.16; older versions silently ignore them).
--
-- How to load it:
--   mysql -u root -p < backend/schema.sql
--
-- WARNING: this file DROPS all five tables first, so running it again
-- wipes all vendor data. That is handy while developing; never run it
-- against a database whose data you want to keep.
--
-- To add newer tables to a database that already has data, use the
-- add_*.sql files instead (add_audit_log.sql, add_auth_tables.sql):
-- they drop nothing.
--
-- Five tables:
--   vendors    one row per vendor (soft-deleted rows stay in the table)
--   documents  uploaded files; one vendor has many documents
--   audit_log  one row per change (created, edited, deleted) to a vendor
--   admins     the people who can sign in
--   sessions   one row per signed-in browser
--
-- Rule of thumb used below:
--   * The BACKEND (FastAPI) is the main place where input is validated
--     and cleaned (trim spaces, uppercase PAN/GST, strip HTML, strip +91
--     from phone). It gives the user friendly, field-level errors.
--   * The DATABASE is the last safety net. The CHECK constraints here
--     repeat the most important format rules, so that even a bug in the
--     backend (or someone typing SQL by hand) cannot store bad data.
-- =====================================================================

-- utf8mb4 = full Unicode (names in Hindi, emoji, etc.).
-- utf8mb4_0900_ai_ci = MySQL 8's default collation. "ci" means
-- case-insensitive comparisons, so 'Foo@x.com' = 'foo@x.com'.
-- That matters for the UNIQUE email index further down.
CREATE DATABASE IF NOT EXISTS vendor_portal
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_0900_ai_ci;

USE vendor_portal;

-- Drop the child tables first: documents and audit_log point at vendors,
-- so MySQL refuses to drop vendors while they still reference it.
DROP TABLE IF EXISTS audit_log;
DROP TABLE IF EXISTS documents;
DROP TABLE IF EXISTS vendors;
-- sessions points at admins, so it goes first.
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS admins;


-- ---------------------------------------------------------------------
-- vendors
-- ---------------------------------------------------------------------
CREATE TABLE vendors (
    -- Surrogate key. UNSIGNED because ids are never negative, which
    -- doubles the usable range. The id is also used in uploaded file
    -- names (vendorId_docType_timestamp.pdf).
    id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,

    -- Spec: required, 3-100 characters.
    -- VARCHAR(100) caps the length; the CHECK enforces the minimum.
    -- CHAR_LENGTH counts characters, LENGTH would count bytes (a Hindi
    -- letter is 3 bytes), so CHAR_LENGTH is the right one here.
    name          VARCHAR(100)  NOT NULL,

    -- Spec: required, valid format, unique.
    -- 254 is the longest valid email address (RFC 5321).
    -- Full format checking is left to the backend (the EMAIL_RE regex
    -- in backend/app/validation.py); a regex for "valid email" in SQL
    -- is either too loose or wrong.
    -- The DB only checks there is something@something.
    email         VARCHAR(254)  NOT NULL,

    -- Stored as exactly 10 digits, first digit 6-9 (Indian mobile).
    -- The backend strips spaces and a leading +91 BEFORE saving, so
    -- '+91 98765 43210' is stored as '9876543210'.
    -- CHAR (fixed length) instead of VARCHAR because it is always 10.
    -- Text, not a number: a number type would happily accept 123.
    phone         CHAR(10)      NOT NULL,

    -- Spec: format ABCDE1234F, unique. Backend uppercases it first.
    pan_number    CHAR(10)      NOT NULL,

    -- Spec: optional, 15-character GSTIN. NULL means "not entered".
    -- Backend must turn an empty string '' into NULL before saving,
    -- otherwise the CHECK below rejects ''.
    -- UNIQUE (mentor's decision, 2026-12-22; the spec does not ask for
    -- it). See uq_vendors_gst below. MySQL allows many NULLs in a
    -- UNIQUE index, so any number of vendors can have no GST number.
    -- That is the second reason '' must become NULL: two '' would clash.
    gst_number    CHAR(15)      NULL,

    -- Spec: dropdown with four fixed values. ENUM makes MySQL reject
    -- anything else. Downside: adding a category later needs an
    -- ALTER TABLE (fine for this project).
    category      ENUM('IT', 'Logistics', 'Manufacturing', 'Services') NOT NULL,

    -- Spec: required. The spec gives no lengths; the mentor approved
    -- these (2026-12-22).
    address       VARCHAR(255)  NOT NULL,
    city          VARCHAR(100)  NOT NULL,

    -- Spec: 6 digits, stored as text. Decision: cannot start with 0
    -- (no Indian PIN code does). Text, not INT, so it is never
    -- treated as a number and always has exactly 6 characters.
    pincode       CHAR(6)       NOT NULL,

    -- Spec: Active / Inactive. Decision: new vendors start Active.
    status        ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',

    -- Soft delete (spec section 3). Deleting a vendor does NOT remove
    -- the row; it sets is_deleted = TRUE and deleted_at = now. The
    -- vendor's document rows and files are kept too.
    -- Every normal query must add  WHERE is_deleted = FALSE.
    -- BOOLEAN in MySQL is really TINYINT(1): FALSE = 0, TRUE = 1.
    is_deleted    BOOLEAN       NOT NULL DEFAULT FALSE,
    deleted_at    DATETIME      NULL,

    -- Set automatically by MySQL (spec: "set automatically").
    -- created_at: filled once when the row is inserted.
    -- updated_at: refreshed on EVERY update of the row, including the
    --             soft delete itself.
    -- DATETIME rather than TIMESTAMP: TIMESTAMP stops working in 2038
    -- and silently converts between time zones. Times are stored in
    -- the MySQL server's time zone; keep that set to one value (UTC
    -- recommended) so they stay comparable.
    created_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP
                                ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    -- Uniqueness. Decision: a soft-deleted vendor's email, PAN and GST
    -- number still block new registrations, so a plain UNIQUE (covering
    -- deleted rows too) is exactly right.
    -- The backend should still check for duplicates first, to show a
    -- nice "email already registered" error; this index is the guard
    -- against two requests racing each other.
    UNIQUE KEY uq_vendors_email (email),
    UNIQUE KEY uq_vendors_pan   (pan_number),
    UNIQUE KEY uq_vendors_gst   (gst_number),

    -- Speeds up the vendor list: "not deleted, newest first".
    INDEX idx_vendors_list (is_deleted, created_at),

    -- ---------------- CHECK constraints (safety net) ----------------
    -- Note the 'c' flag in REGEXP_LIKE(..., 'c'): it makes the match
    -- case-SENSITIVE. Without it, because the column collation is
    -- case-insensitive, [A-Z] would also accept lowercase letters and
    -- 'abcde1234f' would pass the PAN check.

    CONSTRAINT chk_vendors_name_len
        CHECK (CHAR_LENGTH(TRIM(name)) BETWEEN 3 AND 100),

    CONSTRAINT chk_vendors_email_shape
        CHECK (email LIKE '_%@_%._%'),

    CONSTRAINT chk_vendors_phone
        CHECK (REGEXP_LIKE(phone, '^[6-9][0-9]{9}$')),

    -- 5 letters, 4 digits, 1 letter. Uppercase only.
    CONSTRAINT chk_vendors_pan
        CHECK (REGEXP_LIKE(pan_number, '^[A-Z]{5}[0-9]{4}[A-Z]$', 'c')),

    -- GSTIN layout: 2-digit state code, 10-char PAN, 1 entity number
    -- (1-9 or A-Z), the letter Z, 1 checksum character.
    -- Only the format is checked, not the checksum and not that the
    -- embedded PAN matches pan_number (decision: no cross-check).
    -- A NULL makes a CHECK pass, so "no GST number" is allowed.
    CONSTRAINT chk_vendors_gst
        CHECK (REGEXP_LIKE(gst_number,
               '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$', 'c')),

    CONSTRAINT chk_vendors_address_not_blank
        CHECK (TRIM(address) <> ''),

    CONSTRAINT chk_vendors_city_not_blank
        CHECK (TRIM(city) <> ''),

    -- 6 digits, first one 1-9.
    CONSTRAINT chk_vendors_pincode
        CHECK (REGEXP_LIKE(pincode, '^[1-9][0-9]{5}$')),

    -- The two soft-delete columns must agree: either "alive" (FALSE +
    -- no date) or "deleted" (TRUE + a date). Stops half-done deletes.
    CONSTRAINT chk_vendors_soft_delete
        CHECK ((is_deleted = FALSE AND deleted_at IS NULL)
            OR (is_deleted = TRUE  AND deleted_at IS NOT NULL))
) ENGINE = InnoDB;   -- InnoDB: needed for foreign keys and transactions


-- ---------------------------------------------------------------------
-- documents
-- ---------------------------------------------------------------------
-- One vendor -> many documents (one-to-many).
-- The file itself lives on disk; this table only stores WHERE it is.
CREATE TABLE documents (
    id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,

    -- Which vendor owns this file. Same type as vendors.id (a foreign
    -- key requires matching types, including UNSIGNED).
    vendor_id     INT UNSIGNED  NOT NULL,

    -- The three document kinds from spec section 2.2.
    doc_type      ENUM('PAN_CARD', 'GST_CERTIFICATE', 'CANCELLED_CHEQUE') NOT NULL,

    -- Path RELATIVE to the uploads folder, e.g.
    --   '12_PAN_CARD_20261221093015.pdf'
    -- Relative, so moving the uploads folder (or the whole project)
    -- only means changing one setting, not every row.
    -- UNIQUE: two rows must never point at the same file, otherwise
    -- deleting one document would delete the other one's file.
    file_path     VARCHAR(255)  NOT NULL,

    uploaded_at   DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    -- Decision: one file per document type per vendor. Replacing a
    -- document = UPDATE this row's file_path (or delete + insert), and
    -- MySQL rejects a second PAN_CARD row for the same vendor.
    -- This index also serves the foreign key below, so no extra index
    -- on vendor_id is needed (vendor_id is its first column).
    UNIQUE KEY uq_documents_vendor_type (vendor_id, doc_type),
    UNIQUE KEY uq_documents_file_path   (file_path),

    -- vendor_id must point at a real vendor.
    -- ON DELETE CASCADE: if a vendor row were ever HARD-deleted, its
    -- document rows would go with it. With soft delete the vendor row
    -- is never removed, so this does not fire in normal use, and a
    -- soft-deleted vendor keeps its document rows and files (mentor's
    -- decision, 2026-12-22; it overrides spec section 4).
    -- RESTRICT on update: vendor ids never change.
    CONSTRAINT fk_documents_vendor
        FOREIGN KEY (vendor_id) REFERENCES vendors (id)
        ON DELETE CASCADE
        ON UPDATE RESTRICT
) ENGINE = InnoDB;


-- ---------------------------------------------------------------------
-- audit_log
-- ---------------------------------------------------------------------
-- One row per change to a vendor: created, edited or deleted. Written
-- by the backend in the SAME transaction as the change itself, so a
-- change that is rolled back leaves no row, and a saved change always
-- has one. Rows are only ever added, never edited.
CREATE TABLE audit_log (
    id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,

    -- The vendor that changed. Same type as vendors.id.
    vendor_id     INT UNSIGNED  NOT NULL,

    action        ENUM('CREATE', 'UPDATE', 'DELETE') NOT NULL,

    -- Who made the change. There is no login yet, so every row is
    -- 'admin' for now; the admin login (task T8c) will fill in the
    -- real name.
    changed_by    VARCHAR(100)  NOT NULL DEFAULT 'admin',

    -- What an edit changed, as JSON, e.g.
    --   {"fields": {"phone": {"old": "9876543210", "new": "9123456789"}},
    --    "documents": {"PAN_CARD": "replaced"}}
    -- NULL for CREATE and DELETE. JSON instead of one row per field:
    -- one change stays one row, with no second table to join.
    -- Never holds file paths.
    changes       JSON          NULL,

    changed_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),

    -- The log page lists rows newest first (changed_at, then id).
    KEY ix_audit_log_changed (changed_at, id),

    -- Same rules as documents: ON DELETE CASCADE only fires if a vendor
    -- row is HARD-deleted, which the app never does (soft delete keeps
    -- the row, so its history stays). RESTRICT: vendor ids never change.
    -- The foreign key gets its own index on vendor_id from MySQL.
    CONSTRAINT fk_audit_log_vendor
        FOREIGN KEY (vendor_id) REFERENCES vendors (id)
        ON DELETE CASCADE
        ON UPDATE RESTRICT
) ENGINE = InnoDB;



-- ---------------------------------------------------------------------
-- admins
-- ---------------------------------------------------------------------
-- The people who can sign in. There is no sign-up page: an admin is
-- added with the command `python -m app.create_admin` (backend folder).
CREATE TABLE admins (
    id            INT UNSIGNED  NOT NULL AUTO_INCREMENT,

    -- 3-50 characters: letters, digits, dot, underscore, dash (checked
    -- by the backend). The collation ignores case, so "Angad" and
    -- "angad" count as the same name for the UNIQUE key below.
    username      VARCHAR(50)   NOT NULL,

    -- Never the password itself: a scrypt hash with its own random
    -- salt and settings, e.g. 'scrypt$16384$8$1$<salt>$<hash>'.
    password_hash VARCHAR(255)  NOT NULL,

    created_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_admins_username (username)
) ENGINE = InnoDB;


-- ---------------------------------------------------------------------
-- sessions
-- ---------------------------------------------------------------------
-- One row per signed-in browser. Signing in creates a row; signing out
-- deletes it, so the session really ends at once.
CREATE TABLE sessions (
    -- SHA-256 of the random token in the browser's cookie, as 64 hex
    -- characters. Only the hash is stored, so someone who copies this
    -- table still cannot sign in with it.
    token_hash    CHAR(64)      NOT NULL,

    admin_id      INT UNSIGNED  NOT NULL,

    -- 8 hours after signing in. An expired row is refused; the backend
    -- deletes expired rows when someone signs in.
    expires_at    DATETIME      NOT NULL,

    created_at    DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (token_hash),

    -- Deleting an admin signs them out everywhere. RESTRICT: admin ids
    -- never change. The foreign key gets its own index on admin_id.
    CONSTRAINT fk_sessions_admin
        FOREIGN KEY (admin_id) REFERENCES admins (id)
        ON DELETE CASCADE
        ON UPDATE RESTRICT
) ENGINE = InnoDB;


-- ---------------------------------------------------------------------
-- Rules the database CANNOT enforce (backend must do these)
-- ---------------------------------------------------------------------
-- 1. Every vendor must have a PAN_CARD document.
--    (A rule across two tables; CHECK only sees one row.)
-- 2. If gst_number is filled in, a GST_CERTIFICATE document is required.
-- 3. If gst_number is cleared, delete the GST_CERTIFICATE row + file.
-- 4. Sanitising: trim spaces, uppercase PAN/GST, strip HTML tags,
--    strip spaces and leading +91 from phone, '' -> NULL for GST.
-- 5. File type (real MIME type: PDF/JPG/PNG) and size (max 2 MB).
-- 6. Soft delete only sets is_deleted/deleted_at. It keeps the document
--    rows and files, but the backend must not serve them any more.
-- 7. When a document is replaced, delete the OLD file from disk, and
--    only after the commit has succeeded.
