-- =====================================================================
-- Add the admins and sessions tables (admin login) to an EXISTING
-- vendor_portal database.
--
-- Use this once on a database that already has vendors you want to keep.
-- It DROPS NOTHING and changes no other table: it only creates admins
-- and sessions (IF NOT EXISTS, so running it twice does no harm).
-- A brand-new database gets these tables from schema.sql instead.
--
-- Run it as root (the app's own MySQL user is not allowed to create
-- tables). From the project folder, in PowerShell:
--   cmd /c '"C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" -u root -p < backend\add_auth_tables.sql'
-- In bash:
--   mysql -u root -p < backend/add_auth_tables.sql
--
-- Then create your admin (from the backend folder):
--   .venv\Scripts\python -m app.create_admin
--
-- The table definitions below must stay the same as the ones in
-- schema.sql; a test compares them.
-- =====================================================================

USE vendor_portal;

-- ---------------------------------------------------------------------
-- admins
-- ---------------------------------------------------------------------
-- The people who can sign in. There is no sign-up page: an admin is
-- added with the command `python -m app.create_admin` (backend folder).
CREATE TABLE IF NOT EXISTS admins (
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
CREATE TABLE IF NOT EXISTS sessions (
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
