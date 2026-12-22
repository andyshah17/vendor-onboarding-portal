"""
Vendor operations that need the database: create (more to come).

Plain Python on purpose, like validation.py and files.py: no FastAPI.
The API route only turns HTTP into a dict + bytes, calls these
functions, and turns the result back into HTTP. A future CSV import can
call the same functions.

How it is meant to be used:

    vendor, errors = create_vendor(conn, form_fields, {"pan_card": b"..."}, UPLOAD_DIR)
    if errors:
        return 422 with errors   # {"email": "This email is already registered.", ...}
    else:
        return 201 with vendor

The order inside create_vendor (see CLAUDE.md, "Backend design"):
    1. Validate the text fields (validation.py).
    2. Check the files and the cross-field file rules.
    3. Look for duplicates (friendly errors).
    -> any error so far: return them all, NOTHING has been written.
    4. One transaction: insert the vendor (to get its id, which the file
       names need), save each file, insert its documents row, commit.
    5. Anything fails in 4: roll back, delete the files written in 4.

All SQL is parameterised (%s placeholders filled in by the driver), so
user input never becomes part of the SQL text.
"""

from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path
from typing import Any

import pymysql

from app.files import check_file, delete_file, make_filename, save_file
from app.validation import validate_vendor

# Form field name -> documents.doc_type. The order here is the order the
# files are saved and the documents are listed in the result.
FILE_FIELDS = {
    "pan_card": "PAN_CARD",
    "gst_certificate": "GST_CERTIFICATE",
    "cancelled_cheque": "CANCELLED_CHEQUE",
}

# The columns create_vendor writes, in INSERT order. Exactly the fields
# validate_vendor returns, so nothing else (id, is_deleted, ...) can be
# set from outside.
VENDOR_COLUMNS = (
    "name", "email", "phone", "pan_number", "gst_number",
    "category", "address", "city", "pincode", "status",
)

# Columns we send back. Deliberately NOT is_deleted / deleted_at: the
# caller of a normal endpoint never needs them. Documents leave out
# file_path: files are served by document id, never by path.
_PUBLIC_VENDOR_COLUMNS = ("id",) + VENDOR_COLUMNS + ("created_at", "updated_at")

# Fields that must be unique, with the message for a clash. Soft-deleted
# vendors count too (decision in CLAUDE.md), so the checks below do NOT
# filter on is_deleted.
UNIQUE_FIELDS = {
    "email": "This email is already registered.",
    "pan_number": "This PAN number is already registered.",
    "gst_number": "This GST number is already registered.",
}

# The UNIQUE index names in schema.sql -> the field they protect.
_UNIQUE_KEYS = {
    "uq_vendors_email": "email",
    "uq_vendors_pan": "pan_number",
    "uq_vendors_gst": "gst_number",
}

# MySQL error number for "Duplicate entry ... for key ...".
_ER_DUP_ENTRY = 1062

# MySQL 8 names the key as "table.key" in the message, older versions as
# just "key"; accept both.
_DUP_KEY_RE = re.compile(r"for key '(?:[^'.]*\.)?([^'.]+)'")

PAN_REQUIRED = "PAN card copy is required."
GST_CERT_REQUIRED = "GST certificate is required when a GST number is entered."
GST_CERT_WITHOUT_NUMBER = (
    "A GST certificate was uploaded but no GST number was entered. "
    "Enter the GST number or remove the certificate."
)


# ---------------------------------------------------------------------------
# Checks before writing anything
# ---------------------------------------------------------------------------

def check_files(
    clean: dict[str, Any],
    errors: dict[str, str],
    files: dict[str, bytes | None],
) -> dict[str, tuple[str, bytes]]:
    """Check each upload and the rules that link files to fields.

    Adds problems to `errors` (under the file's field name) and returns
    {field: (ext, bytes)} for the files that passed.

    "Was a GST number entered?" looks at what the admin TYPED: if they
    typed an invalid one, it is in `errors`, not in `clean`, and the
    certificate is still needed. Telling them both now saves a round trip.
    """
    checked: dict[str, tuple[str, bytes]] = {}
    for field in FILE_FIELDS:
        content = files.get(field)
        if content is None:
            continue
        ext, error = check_file(content)
        if error:
            errors[field] = error
        else:
            checked[field] = (ext, content)

    if files.get("pan_card") is None:
        errors["pan_card"] = PAN_REQUIRED

    gst_entered = clean.get("gst_number") is not None or "gst_number" in errors
    has_cert = files.get("gst_certificate") is not None
    if gst_entered and not has_cert:
        errors["gst_certificate"] = GST_CERT_REQUIRED
    elif has_cert and not gst_entered and "gst_certificate" not in errors:
        # Decision: do not store a certificate for no number. It would
        # also be deleted again by the next edit ("GST cleared deletes
        # the certificate"), so keeping it would only confuse.
        errors["gst_certificate"] = GST_CERT_WITHOUT_NUMBER
    return checked


def find_duplicates(conn, clean: dict[str, Any]) -> dict[str, str]:
    """Return {field: message} for email / PAN / GST already in use.

    Only fields that passed validation are looked up (an invalid email
    cannot be a duplicate). Searches ALL rows, soft-deleted included.
    Email matches ignoring case because the column's collation is
    case-insensitive (utf8mb4_0900_ai_ci).

    This is for friendly messages only. Two requests at the same moment
    can both pass it; the UNIQUE indexes then stop the second one, and
    create_vendor turns that error into the same message.
    """
    errors: dict[str, str] = {}
    with conn.cursor() as cur:
        for field, message in UNIQUE_FIELDS.items():
            value = clean.get(field)
            if value is None:
                continue
            # `field` comes from UNIQUE_FIELDS above, never from the user,
            # so putting it in the SQL text is safe; the value is a parameter.
            cur.execute(f"SELECT 1 FROM vendors WHERE {field} = %s LIMIT 1", (value,))
            if cur.fetchone():
                errors[field] = message
    return errors


def _duplicate_field(exc: BaseException) -> str | None:
    """If `exc` is MySQL's duplicate-key error on a vendor field, return the field."""
    if not isinstance(exc, pymysql.err.IntegrityError) or exc.args[0] != _ER_DUP_ENTRY:
        return None
    match = _DUP_KEY_RE.search(str(exc.args[1]) if len(exc.args) > 1 else "")
    return _UNIQUE_KEYS.get(match.group(1)) if match else None


# ---------------------------------------------------------------------------
# Reading back
# ---------------------------------------------------------------------------

def _iso(value: Any) -> Any:
    """datetime -> "2026-12-22T10:30:15" so the result is JSON-ready."""
    return value.isoformat() if isinstance(value, datetime) else value


def get_vendor(conn, vendor_id: int) -> dict[str, Any] | None:
    """One vendor with its documents, or None if missing or soft-deleted."""
    with conn.cursor() as cur:
        cur.execute(
            f"SELECT {', '.join(_PUBLIC_VENDOR_COLUMNS)} FROM vendors"
            " WHERE id = %s AND is_deleted = FALSE",
            (vendor_id,),
        )
        row = cur.fetchone()
        if row is None:
            return None
        cur.execute(
            "SELECT id, doc_type, uploaded_at FROM documents"
            " WHERE vendor_id = %s ORDER BY id",
            (vendor_id,),
        )
        docs = cur.fetchall()
    vendor = {key: _iso(value) for key, value in row.items()}
    vendor["documents"] = [{key: _iso(value) for key, value in d.items()} for d in docs]
    return vendor


# ---------------------------------------------------------------------------
# Create
# ---------------------------------------------------------------------------

def create_vendor(
    conn,
    data: dict[str, Any],
    files: dict[str, bytes | None],
    upload_dir: Path,
    now: datetime | None = None,
) -> tuple[dict[str, Any] | None, dict[str, str]]:
    """Validate and save one new vendor with its documents.

    Args:
        conn:       a DB connection with autocommit OFF (app/db.py).
        data:       raw text fields, keys = schema column names.
        files:      {"pan_card": bytes, ...}; None or missing = not uploaded.
        upload_dir: folder the files are saved in.
        now:        timestamp for the file names (tests pass a fixed one).

    Returns:
        (vendor, {})    - saved; vendor as returned by get_vendor().
        (None, errors)  - nothing saved; {field: message}.
    Raises:
        Anything unexpected (DB down, disk error) after rolling back and
        removing the files this call wrote.
    """
    clean, errors = validate_vendor(data)
    checked = check_files(clean, errors, files)
    errors.update(find_duplicates(conn, clean))
    if errors:
        # The duplicate SELECTs opened a transaction; end it cleanly.
        conn.rollback()
        return None, errors

    now = now or datetime.now()
    saved: list[str] = []
    try:
        with conn.cursor() as cur:
            cur.execute(
                f"INSERT INTO vendors ({', '.join(VENDOR_COLUMNS)})"
                f" VALUES ({', '.join(['%s'] * len(VENDOR_COLUMNS))})",
                tuple(clean[col] for col in VENDOR_COLUMNS),
            )
            vendor_id = cur.lastrowid
            for field, (ext, content) in checked.items():
                doc_type = FILE_FIELDS[field]
                name = save_file(upload_dir, make_filename(vendor_id, doc_type, ext, now), content)
                saved.append(name)
                cur.execute(
                    "INSERT INTO documents (vendor_id, doc_type, file_path) VALUES (%s, %s, %s)",
                    (vendor_id, doc_type, name),
                )
        conn.commit()
    except Exception as exc:
        _undo(conn, upload_dir, saved)
        field = _duplicate_field(exc)
        if field is not None:
            return None, {field: UNIQUE_FIELDS[field]}
        raise

    return get_vendor(conn, vendor_id), {}


def _undo(conn, upload_dir: Path, saved: list[str]) -> None:
    """Roll back and delete the files this call wrote.

    Each step is best effort: if the rollback itself fails (e.g. the
    connection dropped), MySQL discards the unfinished transaction on its
    own, and we still want the files gone. A file that cannot be deleted
    is left rather than hiding the original error behind a new one.
    """
    try:
        conn.rollback()
    except Exception:
        pass
    for name in saved:
        try:
            delete_file(upload_dir, name)
        except (OSError, ValueError):
            pass
