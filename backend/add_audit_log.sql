-- =====================================================================
-- Add the audit_log table to an EXISTING vendor_portal database.
--
-- Use this once on a database that already has vendors you want to keep.
-- It DROPS NOTHING and changes no other table: it only creates audit_log
-- (IF NOT EXISTS, so running it twice does no harm).
-- A brand-new database gets the table from schema.sql instead.
--
-- Run it as root (the app's own MySQL user is not allowed to create
-- tables). From the project folder, in PowerShell:
--   cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < backend\add_audit_log.sql'
-- In bash:
--   mysql -u root -p < backend/add_audit_log.sql
--
-- The table definition below must stay the same as the one in
-- schema.sql; a test compares the two.
-- =====================================================================

USE vendor_portal;

-- ---------------------------------------------------------------------
-- audit_log
-- ---------------------------------------------------------------------
-- One row per change to a vendor: created, edited or deleted. Written
-- by the backend in the SAME transaction as the change itself, so a
-- change that is rolled back leaves no row, and a saved change always
-- has one. Rows are only ever added, never edited.
CREATE TABLE IF NOT EXISTS audit_log (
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
