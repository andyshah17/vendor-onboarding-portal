"""
Vendor operations that need the database: create, read, list, edit, delete.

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
       names need), save each file, insert its documents row, read the
       vendor back, commit.
    5. Anything fails in 4: roll back, delete the files written in 4.

All SQL is parameterised (%s placeholders filled in by the driver), so
user input never becomes part of the SQL text.
"""

from __future__ import annotations

import csv
import io
import math
import re
from datetime import datetime
from pathlib import Path
from typing import Any

import pymysql

from app.audit import record, vendor_changes
from app.files import check_file, delete_file, make_filename, resolve_upload_path, save_file
from app.validation import CATEGORIES, STATUSES, pick_choice, validate_vendor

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

def _check_uploads(
    files: dict[str, bytes | None],
    errors: dict[str, str],
) -> dict[str, tuple[str, bytes]]:
    """Check each uploaded file on its own (empty, size, type).

    Shared by create and edit, so both give the same messages. Adds
    problems to `errors` and returns {field: (ext, bytes)} for the good ones.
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
    return checked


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
    checked = _check_uploads(files, errors)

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


def find_duplicates(conn, clean: dict[str, Any], exclude_id: int | None = None) -> dict[str, str]:
    """Return {field: message} for email / PAN / GST already in use.

    Only fields that passed validation are looked up (an invalid email
    cannot be a duplicate). Searches ALL rows, soft-deleted included.
    Email matches ignoring case because the column's collation is
    case-insensitive (utf8mb4_0900_ai_ci).

    exclude_id: on an edit, the vendor being edited. Its own values are
    not "taken by someone else", so keeping its email (or changing only
    its case) is fine.

    This is for friendly messages only. Two requests at the same moment
    can both pass it; the UNIQUE indexes then stop the second one, and
    create_vendor / update_vendor turn that error into the same message.
    """
    errors: dict[str, str] = {}
    # id 0 never exists (ids start at 1), so "id <> 0" excludes nobody.
    skip = exclude_id or 0
    with conn.cursor() as cur:
        for field, message in UNIQUE_FIELDS.items():
            value = clean.get(field)
            if value is None:
                continue
            # `field` comes from UNIQUE_FIELDS above, never from the user,
            # so putting it in the SQL text is safe; the value is a parameter.
            cur.execute(
                f"SELECT 1 FROM vendors WHERE {field} = %s AND id <> %s LIMIT 1",
                (value, skip),
            )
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
# Ids from the URL
# ---------------------------------------------------------------------------

# vendors.id and documents.id are INT UNSIGNED in schema.sql.
_MAX_ID = 4294967295
_MAX_ID_DIGITS = len(str(_MAX_ID))  # 10
_ASCII_DIGITS_RE = re.compile(r"[0-9]+")


def parse_id(raw: str) -> int | None:
    """"42" -> 42; anything that cannot be a row id -> None.

    The routes take the id as text and use this, so "abc" in the URL is
    simply "not found" (404) instead of FastAPI's own 422 shape.

    Only ASCII digits: Python's int() also accepts " 7", "+7" and digits
    from other scripts (e.g. Arabic-Indic digits), which are not ids.
    Values above the column's maximum can never match a row, so they are
    rejected here rather than sent to MySQL.
    """
    if not isinstance(raw, str) or not _ASCII_DIGITS_RE.fullmatch(raw):
        return None
    digits = raw.lstrip("0")
    # Python's int() refuses strings over 4300 digits, and an INT UNSIGNED
    # id has at most 10, so anything longer is "not found" without int().
    if len(digits) > _MAX_ID_DIGITS:
        return None
    value = int(digits or "0")
    return value if 1 <= value <= _MAX_ID else None


# ---------------------------------------------------------------------------
# List
# ---------------------------------------------------------------------------

PAGE_SIZE = 10
PAGE_MAX_DIGITS = 100
SEARCH_MAX_LENGTH = 100

PAGE_ERROR = "Page must be a whole number of 1 or more."
SEARCH_TOO_LONG = f"Search must be {SEARCH_MAX_LENGTH} characters or fewer."
# Same wording as validation.py uses for the vendor form.
CATEGORY_ERROR = "Category must be one of: " + ", ".join(CATEGORIES) + "."
STATUS_ERROR = "Status must be Active or Inactive."


def validate_list_params(raw: dict[str, str | None]) -> tuple[dict[str, Any], dict[str, str]]:
    """Check the list page's query parameters.

    Args:
        raw: {"page", "search", "category", "status"} as the URL gave
             them (text), missing keys or None = not given.

    Returns:
        (clean, errors) like validate_vendor. clean always has all four
        keys: page (int, default 1) and the rest (str or None = no filter).

    Rules:
        page     - ASCII digits only, 1 or more, at most 100 digits after
                   leading zeros. Not trimmed: " 2" is an
                   error, so a broken link shows up instead of half-working.
        search   - trimmed; blank = no filter; max 100 characters (a
                   search box needs no more, and it caps the work per query).
        category - matched ignoring case, returned in official spelling
        status     (same helper as the vendor form); blank = no filter.
    """
    clean: dict[str, Any] = {"page": 1, "search": None, "category": None, "status": None}
    errors: dict[str, str] = {}

    page = raw.get("page")
    if page is not None:
        digits = page.lstrip("0")
        # Python's int() refuses strings over 4300 digits, so cap the length
        # first; 100 digits is far past any real page and still just "empty".
        if _ASCII_DIGITS_RE.fullmatch(page) and 0 < len(digits) <= PAGE_MAX_DIGITS:
            clean["page"] = int(digits)
        else:
            errors["page"] = PAGE_ERROR

    search = (raw.get("search") or "").strip()
    if len(search) > SEARCH_MAX_LENGTH:
        errors["search"] = SEARCH_TOO_LONG
    elif search:
        clean["search"] = search

    for field, choices, message in (
        ("category", CATEGORIES, CATEGORY_ERROR),
        ("status", STATUSES, STATUS_ERROR),
    ):
        value = (raw.get(field) or "").strip()
        if not value:
            continue
        picked = pick_choice(value, choices)
        if picked is None:
            errors[field] = message
        else:
            clean[field] = picked

    return clean, errors


def _like_contains(text: str) -> str:
    """Build a LIKE pattern meaning "contains `text`, literally".

    In LIKE, "%" means "anything" and "_" means "any one character", so a
    search for "100%" would match "1000". Putting a backslash before each
    of them (and before a backslash itself, done FIRST so the added ones
    are not doubled) makes them plain characters. The SQL says
    ESCAPE '\\' so this does not depend on the server's default.
    """
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _list_filters(
    search: str | None,
    category: str | None,
    status: str | None,
) -> tuple[str, list[Any]]:
    """The WHERE text and its values for the list and the CSV export.

    One function for both, so the export always holds exactly the vendors
    the list shows for the same search and filters.

    Returns ("is_deleted = FALSE AND ...", [values for the %s marks]).
    """
    # WHERE parts are fixed text written here; user values go in `args`.
    where = ["is_deleted = FALSE"]
    args: list[Any] = []
    if search:
        pattern = _like_contains(search)
        where.append(r"(name LIKE %s ESCAPE '\\' OR email LIKE %s ESCAPE '\\')")
        args += [pattern, pattern]
    if category:
        where.append("category = %s")
        args.append(category)
    if status:
        where.append("status = %s")
        args.append(status)
    return " AND ".join(where), args


def list_vendors(
    conn,
    page: int,
    search: str | None,
    category: str | None,
    status: str | None,
) -> dict[str, Any]:
    """One page of non-deleted vendors, newest first.

    Args are already checked by validate_list_params (official spelling
    for category/status, page >= 1).

    Returns:
        {"items": [...], "page", "page_size", "total", "total_pages"}.
        Items have the same fields as get_vendor() minus "documents" (the
        list does not need them, and it saves a query per row).
        A page past the end gives items [] - not an error, so a page that
        became empty after a delete just shows "no results".

    Order: created_at DESC, then id DESC. created_at has whole seconds, so
    vendors added in the same second need the id to keep a stable order
    (otherwise one could show up on two pages, or on none).

    Search: name OR email contains the text. Case is ignored by the
    columns' collation (utf8mb4_0900_ai_ci), not by LOWER(), which keeps
    it simple. The leading "%" means the index cannot help, which is fine
    for an admin list of this size.
    """
    where_sql, args = _list_filters(search, category, status)

    with conn.cursor() as cur:
        cur.execute(f"SELECT COUNT(*) AS n FROM vendors WHERE {where_sql}", args)
        total = cur.fetchone()["n"]
        offset = (page - 1) * PAGE_SIZE
        rows: list[dict[str, Any]] = []
        # Past the end: skip the query. This also keeps an absurd page
        # number from becoming an OFFSET too big for MySQL.
        if offset < total:
            cur.execute(
                f"SELECT {', '.join(_PUBLIC_VENDOR_COLUMNS)} FROM vendors"
                f" WHERE {where_sql}"
                " ORDER BY created_at DESC, id DESC"
                " LIMIT %s OFFSET %s",
                args + [PAGE_SIZE, offset],
            )
            rows = cur.fetchall()
    # End the read transaction so the connection holds no snapshot.
    conn.rollback()

    return {
        "items": [{key: _iso(value) for key, value in row.items()} for row in rows],
        "page": page,
        "page_size": PAGE_SIZE,
        "total": total,
        "total_pages": math.ceil(total / PAGE_SIZE),
    }


# ---------------------------------------------------------------------------
# CSV export
# ---------------------------------------------------------------------------

# Column -> header text in the CSV, in the order of _PUBLIC_VENDOR_COLUMNS.
CSV_HEADERS = {
    "id": "ID",
    "name": "Name",
    "email": "Email",
    "phone": "Phone",
    "pan_number": "PAN number",
    "gst_number": "GST number",
    "category": "Category",
    "address": "Address",
    "city": "City",
    "pincode": "Pincode",
    "status": "Status",
    "created_at": "Created at",
    "updated_at": "Updated at",
}

# A spreadsheet treats a cell starting with one of these as a formula
# (tab and carriage return can hide one). See guard_formula.
_FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r")

# The "byte order mark". Excel opens a CSV without it in the computer's
# old local code page, so "Café" shows as "CafÃ©". With it, Excel knows
# the file is UTF-8. Other programs simply skip it.
_UTF8_BOM = "\ufeff"


def guard_formula(value: Any) -> Any:
    """Make a text cell safe to open in Excel ("CSV injection").

    A value such as "=HYPERLINK(...)" would be run as a formula when the
    file is opened. A leading ' makes Excel show it as plain text instead.
    Ordinary values ("Café Ltd", "9876543210") are returned unchanged, and
    so is anything that is not text (the id, None).
    """
    if isinstance(value, str) and value.startswith(_FORMULA_STARTS):
        return "'" + value
    return value


def export_vendors_csv(
    conn,
    search: str | None,
    category: str | None,
    status: str | None,
) -> str:
    """Every non-deleted vendor matching the filters, as CSV text.

    Same filters (_list_filters) and same order as list_vendors, but all
    matches at once: no pages and no COUNT. Args are already checked by
    validate_list_params.

    The text starts with a UTF-8 BOM (see _UTF8_BOM), then a header row.
    An empty GST number (NULL) is an empty cell; dates are the same ISO
    text as the API. The csv module adds the quotes needed for commas,
    quotes and new lines inside a value.
    """
    where_sql, args = _list_filters(search, category, status)
    with conn.cursor() as cur:
        cur.execute(
            f"SELECT {', '.join(_PUBLIC_VENDOR_COLUMNS)} FROM vendors"
            f" WHERE {where_sql}"
            " ORDER BY created_at DESC, id DESC",
            args,
        )
        rows = cur.fetchall()
    # End the read transaction so the connection holds no snapshot.
    conn.rollback()

    out = io.StringIO()
    out.write(_UTF8_BOM)
    writer = csv.writer(out)
    writer.writerow(CSV_HEADERS[column] for column in _PUBLIC_VENDOR_COLUMNS)
    for row in rows:
        writer.writerow(
            guard_formula(_iso(row[column])) for column in _PUBLIC_VENDOR_COLUMNS
        )
    return out.getvalue()


# ---------------------------------------------------------------------------
# Documents
# ---------------------------------------------------------------------------

# Stored extension -> Content-Type. Our files only ever get these three
# extensions (files.py names them from the detected type).
MEDIA_TYPES = {
    "pdf": "application/pdf",
    "png": "image/png",
    "jpg": "image/jpeg",
}


def find_document_file(conn, upload_dir: Path, document_id: int) -> tuple[Path, str, str] | None:
    """Where a document's file is, to serve it: (full path, media type, filename).

    None ("not found") when:
        * there is no such document,
        * its vendor is soft-deleted (their files stay on disk but are
          not served - decision in CLAUDE.md),
        * the stored path leaves the uploads folder (resolve_upload_path
          says no) - a bad DB value must never expose other files,
        * the file is not on disk (or is a folder),
        * the extension is not one we create. We never serve a type we
          did not check on upload, e.g. an .html file someone put there.
    All of these look the same to the caller on purpose: a 404 that does
    not tell an outsider which check failed.
    """
    with conn.cursor() as cur:
        cur.execute(
            "SELECT d.file_path FROM documents d"
            " JOIN vendors v ON v.id = d.vendor_id"
            " WHERE d.id = %s AND v.is_deleted = FALSE",
            (document_id,),
        )
        row = cur.fetchone()
    conn.rollback()
    if row is None:
        return None

    try:
        path = resolve_upload_path(upload_dir, row["file_path"])
    except ValueError:
        return None
    media_type = MEDIA_TYPES.get(path.suffix.lstrip(".").lower())
    if media_type is None or not path.is_file():
        return None
    return path, media_type, path.name


# ---------------------------------------------------------------------------
# Create
# ---------------------------------------------------------------------------

def create_vendor(
    conn,
    data: dict[str, Any],
    files: dict[str, bytes | None],
    upload_dir: Path,
    now: datetime | None = None,
    changed_by: str | None = None,
) -> tuple[dict[str, Any] | None, dict[str, str]]:
    """Validate and save one new vendor with its documents.

    Args:
        conn:       a DB connection with autocommit OFF (app/db.py).
        data:       raw text fields, keys = schema column names.
        files:      {"pan_card": bytes, ...}; None or missing = not uploaded.
        upload_dir: folder the files are saved in.
        now:        timestamp for the file names (tests pass a fixed one).
        changed_by: the signed-in admin, for the audit log (None = the
                    database default, "admin").

    Returns:
        (vendor, {})    - saved; vendor as returned by get_vendor().
        (None, errors)  - nothing saved; {field: message}.
    Raises:
        Anything unexpected (DB down, disk error) after rolling back and
        removing the files this call wrote. A deadlock or lock wait
        timeout is first retried once (see _retry_on_lock_error).
    """
    return _retry_on_lock_error(
        conn, lambda: _create_attempt(conn, data, files, upload_dir, now, changed_by)
    )


def _create_attempt(
    conn, data, files, upload_dir, now, changed_by
) -> tuple[dict[str, Any] | None, dict[str, str]]:
    """One try of create_vendor, up to and including the commit.

    Returns what create_vendor returns. Everything is checked again on
    each try: on a retry, someone may have taken the email in between.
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
        # Same transaction: a rollback (or retry) takes the log row with it.
        record(conn, vendor_id, "CREATE", changed_by=changed_by)
        # Read it back BEFORE the commit (see _read_back).
        vendor = _read_back(conn, vendor_id)
        conn.commit()
    except Exception as exc:
        _undo(conn, upload_dir, saved)
        field = _duplicate_field(exc)
        if field is not None:
            return None, {field: UNIQUE_FIELDS[field]}
        raise

    return vendor, {}


def _read_back(conn, vendor_id: int) -> dict[str, Any]:
    """The vendor as this transaction saved it, read just BEFORE the commit.

    Why before: right after our commit another request may soft-delete
    the vendor (a delete waiting on our row lock goes the moment we
    commit). Reading afterwards would then find nothing, and the admin
    would get an empty answer for an edit that WAS saved. Before the
    commit the row is still ours (inserted or locked by us) and our own
    changes are visible, so this is exactly what the commit saves.
    """
    vendor = get_vendor(conn, vendor_id)
    if vendor is None:
        # Cannot happen while we hold the row; never hand back "nothing".
        raise VendorNotFound(vendor_id)
    return vendor


# MySQL error numbers for "this transaction lost a race for a lock".
_ER_LOCK_WAIT_TIMEOUT = 1205
_ER_LOCK_DEADLOCK = 1213
_LOCK_ERRORS = {_ER_LOCK_WAIT_TIMEOUT, _ER_LOCK_DEADLOCK}


def _retry_on_lock_error(conn, attempt):
    """Run attempt(); if MySQL reports a deadlock or a lock wait timeout,
    run it ONCE more from the very start. A second one is raised.

    InnoDB deadlocks are normal when requests run at the same time, and
    MySQL's documented advice is simply to retry the transaction.

    `attempt` must undo its own work before raising (roll back, delete
    the files it wrote), as _create_attempt / _update_attempt do, and
    must stop at the commit: nothing after a commit may be repeated.
    """
    for try_number in (1, 2):
        try:
            return attempt()
        except pymysql.err.OperationalError as exc:
            if exc.args[0] not in _LOCK_ERRORS:
                raise
            # A lock wait timeout ends only the statement, not the
            # transaction, and it can come before the attempt's own undo
            # (e.g. while waiting for the vendor row lock). Release it.
            _rollback_quietly(conn)
            if try_number == 2:
                raise


def _rollback_quietly(conn) -> None:
    """Roll back, best effort: if the rollback itself fails (e.g. the
    connection dropped), MySQL discards the unfinished transaction on its
    own, and the caller's original error is the one worth reporting."""
    try:
        conn.rollback()
    except Exception:
        pass


def _undo(conn, upload_dir: Path, saved: list[str]) -> None:
    """Roll back and delete the files this call wrote.

    Each step is best effort (see _rollback_quietly). A file that cannot
    be deleted is left rather than hiding the original error behind a
    new one.
    """
    _rollback_quietly(conn)
    for name in saved:
        try:
            delete_file(upload_dir, name)
        except (OSError, ValueError):
            pass


# ---------------------------------------------------------------------------
# Edit
# ---------------------------------------------------------------------------

GST_CERT_NEW_NUMBER = "Upload the GST certificate for the new GST number."
PAN_CARD_NEW_NUMBER = "Upload the PAN card copy for the new PAN number."
# Two replaces of the same document within one second would get the same
# file name (the timestamp has whole seconds) and save_file never
# overwrites. Rare, and a retry a second later works.
TRY_AGAIN = "Please try again in a moment."


class VendorNotFound(LookupError):
    """The vendor does not exist or is soft-deleted (the route answers 404)."""


def check_edit_files(
    clean: dict[str, Any],
    errors: dict[str, str],
    files: dict[str, bytes | None],
    current: dict[str, Any],
    on_file: dict[str, str],
) -> dict[str, tuple[str, bytes]]:
    """Like check_files, but for an edit: the rules apply to the vendor
    AS IT WILL BE after the edit.

    Args:
        current: the vendor's stored pan_number and gst_number.
        on_file: {doc_type: file_path} of the documents it has now.

    Rules:
        * A NEW PAN number needs a new PAN card in this request: the card
          on file shows the old number. Same PAN: the card is optional
          (sent = replace).
        * A NEW GST number (none before, or a different one) needs a new
          certificate, for the same reason. Same GST number: optional,
          as long as a certificate is on file.
        * No GST number: a certificate upload is rejected as on create.
          One on file is deleted by update_vendor after the commit.
        * Cancelled cheque: always optional; sent = add or replace.
    "New" compares CLEANED values, so "abcde1234f" is the same PAN as
    the stored "ABCDE1234F".
    """
    checked = _check_uploads(files, errors)

    pan = clean.get("pan_number")
    if files.get("pan_card") is None:
        if pan is not None and pan != current["pan_number"]:
            errors["pan_card"] = PAN_CARD_NEW_NUMBER
        elif "PAN_CARD" not in on_file:
            # Should not happen (create requires one), but every vendor
            # must keep a PAN card.
            errors["pan_card"] = PAN_REQUIRED

    gst = clean.get("gst_number")
    has_cert = files.get("gst_certificate") is not None
    if gst is not None:
        if not has_cert:
            if gst != current["gst_number"]:
                errors["gst_certificate"] = GST_CERT_NEW_NUMBER
            elif "GST_CERTIFICATE" not in on_file:
                errors["gst_certificate"] = GST_CERT_REQUIRED
    elif "gst_number" in errors:
        # An invalid GST number was typed: we cannot tell yet if it is
        # new. Ask for a certificate only if there is none at all,
        # which is what create would say too.
        if not has_cert and "GST_CERTIFICATE" not in on_file:
            errors["gst_certificate"] = GST_CERT_REQUIRED
    elif has_cert and "gst_certificate" not in errors:
        errors["gst_certificate"] = GST_CERT_WITHOUT_NUMBER
    return checked


def update_vendor(
    conn,
    vendor_id: int,
    data: dict[str, Any],
    files: dict[str, bytes | None],
    upload_dir: Path,
    now: datetime | None = None,
    changed_by: str | None = None,
) -> tuple[dict[str, Any] | None, dict[str, str]]:
    """Full update of one vendor: every field, plus any documents sent.

    Args: like create_vendor, plus the id of the vendor to edit.
        files: only the documents to add or replace; a missing one keeps
               what is on file.

    Returns:
        (vendor, {})    - saved; vendor as returned by get_vendor().
        (None, errors)  - nothing changed; {field: message}.
    Raises:
        VendorNotFound  - no such vendor, or it is soft-deleted.
        Anything unexpected, after rolling back and removing the NEW
        files this call wrote (the old files are never touched then).

    Order (see CLAUDE.md, "Backend design"):
        1. Lock the vendor row (SELECT ... FOR UPDATE), then read its
           documents (plain read). Locking FIRST means a second edit of
           the same vendor waits for this one, so the rules below never
           look at stale data, and two edits cannot both decide to
           delete the same old file.
        2. Validate fields, files, edit rules, duplicates. Any error:
           roll back (releases the lock), nothing written.
        3. Same transaction: UPDATE the vendor, save each new file, point
           its documents row at it (or insert one), delete the GST
           certificate row if the GST number was cleared, read the
           vendor back (_read_back). Commit.
        4. Only AFTER the commit: delete the replaced files and the
           cleared certificate's file. Before the commit they are still
           what the DB points at; a failed transaction must leave them.
    Steps 1-3 are retried once on a deadlock or lock wait timeout (see
    _retry_on_lock_error); step 4 runs once, after the commit.
    """
    vendor, to_delete, errors = _retry_on_lock_error(
        conn, lambda: _update_attempt(conn, vendor_id, data, files, upload_dir, now, changed_by)
    )
    if errors:
        return None, errors

    for name in to_delete:
        try:
            delete_file(upload_dir, name)
        except (OSError, ValueError):
            # The edit IS saved; failing the request now would tell the
            # admin it was not. The old file stays on disk as a stray,
            # unused file (known limit: nothing cleans strays up yet).
            pass

    # Read back before the commit (_read_back), so a delete that comes
    # right after our commit cannot turn a saved edit into "nothing".
    return vendor, {}


def _update_attempt(
    conn, vendor_id, data, files, upload_dir, now, changed_by
) -> tuple[dict[str, Any] | None, list[str], dict[str, str]]:
    """One try of update_vendor, steps 1-3 (up to and including the commit).

    Returns (saved vendor, old files to delete now that the commit is
    done, {}) or (None, [], errors). Everything is read and checked
    again on each try.
    """
    with conn.cursor() as cur:
        # Every form column, not only PAN and GST: the audit log compares
        # them with the new values (audit.vendor_changes).
        cur.execute(
            f"SELECT {', '.join(VENDOR_COLUMNS)} FROM vendors"
            " WHERE id = %s AND is_deleted = FALSE FOR UPDATE",
            (vendor_id,),
        )
        current = cur.fetchone()
        if current is None:
            conn.rollback()
            raise VendorNotFound(vendor_id)
        # A plain SELECT on purpose, NOT "FOR UPDATE":
        # * No lock is needed. A vendor's documents rows only change while
        #   that vendor's row is locked (here, just above), and
        #   create_vendor only inserts documents for its own brand-new
        #   vendor. So the vendor lock already keeps them still.
        # * It still sees the latest committed rows. MySQL takes this
        #   transaction's snapshot at its first plain read, which is this
        #   one, AFTER we got the vendor lock, i.e. after any earlier edit
        #   of this vendor committed.
        # * FOR UPDATE here also locked the GAPS next to these rows in the
        #   index. Another vendor's edit inserting a documents row could
        #   land in such a gap and wait on us while we waited on it (for an
        #   email it had just taken): a deadlock, seen by QA.
        cur.execute(
            "SELECT doc_type, file_path FROM documents WHERE vendor_id = %s",
            (vendor_id,),
        )
        on_file = {row["doc_type"]: row["file_path"] for row in cur.fetchall()}

    clean, errors = validate_vendor(data)
    checked = check_edit_files(clean, errors, files, current, on_file)
    errors.update(find_duplicates(conn, clean, exclude_id=vendor_id))
    if errors:
        conn.rollback()
        return None, [], errors

    now = now or datetime.now()
    saved: list[str] = []      # new files written by this call
    to_delete: list[str] = []  # old files to remove after the commit
    documents: dict[str, str] = {}  # doc_type -> "added"/"replaced"/"removed", for the log
    try:
        with conn.cursor() as cur:
            # Every editable column, never id / is_deleted / deleted_at /
            # created_at (VENDOR_COLUMNS holds only the form fields).
            cur.execute(
                f"UPDATE vendors SET {', '.join(f'{col} = %s' for col in VENDOR_COLUMNS)}"
                " WHERE id = %s",
                tuple(clean[col] for col in VENDOR_COLUMNS) + (vendor_id,),
            )
            for field, (ext, content) in checked.items():
                doc_type = FILE_FIELDS[field]
                try:
                    name = save_file(
                        upload_dir, make_filename(vendor_id, doc_type, ext, now), content
                    )
                except FileExistsError:
                    _undo(conn, upload_dir, saved)
                    return None, [], {field: TRY_AGAIN}
                saved.append(name)
                if doc_type in on_file:
                    cur.execute(
                        "UPDATE documents SET file_path = %s, uploaded_at = CURRENT_TIMESTAMP"
                        " WHERE vendor_id = %s AND doc_type = %s",
                        (name, vendor_id, doc_type),
                    )
                    to_delete.append(on_file[doc_type])
                    documents[doc_type] = "replaced"
                else:
                    cur.execute(
                        "INSERT INTO documents (vendor_id, doc_type, file_path)"
                        " VALUES (%s, %s, %s)",
                        (vendor_id, doc_type, name),
                    )
                    documents[doc_type] = "added"
            if clean["gst_number"] is None and "GST_CERTIFICATE" in on_file:
                # GST number cleared: the certificate goes too (row now,
                # file after the commit).
                cur.execute(
                    "DELETE FROM documents WHERE vendor_id = %s AND doc_type = 'GST_CERTIFICATE'",
                    (vendor_id,),
                )
                to_delete.append(on_file["GST_CERTIFICATE"])
                documents["GST_CERTIFICATE"] = "removed"
        # Log the edit in the same transaction. An edit that changes
        # nothing (same values, no files) writes no row.
        changes = vendor_changes(current, clean, documents)
        if changes is not None:
            record(conn, vendor_id, "UPDATE", changes, changed_by=changed_by)
        vendor = _read_back(conn, vendor_id)
        conn.commit()
    except Exception as exc:
        _undo(conn, upload_dir, saved)
        field = _duplicate_field(exc)
        if field is not None:
            return None, [], {field: UNIQUE_FIELDS[field]}
        raise

    return vendor, to_delete, {}


# ---------------------------------------------------------------------------
# Delete
# ---------------------------------------------------------------------------

def soft_delete_vendor(conn, vendor_id: int, changed_by: str | None = None) -> bool:
    """Soft-delete one vendor. True if it was deleted now, False if it is
    missing or was already deleted (the route answers 404 for both).

    Only is_deleted and deleted_at change. The documents rows and files
    are KEPT (mentor's decision, CLAUDE.md): they are simply no longer
    listed or served. "AND is_deleted = FALSE" keeps the first deleted_at
    when the same vendor is deleted twice.

    The audit log row is written in the same transaction, and only when
    a vendor was really deleted now (not for a missing one). changed_by
    is the signed-in admin, as in create_vendor.
    """
    try:
        with conn.cursor() as cur:
            changed = cur.execute(
                "UPDATE vendors SET is_deleted = TRUE, deleted_at = CURRENT_TIMESTAMP"
                " WHERE id = %s AND is_deleted = FALSE",
                (vendor_id,),
            )
        if changed == 1:
            record(conn, vendor_id, "DELETE", changed_by=changed_by)
        conn.commit()
    except Exception:
        # Neither the delete nor its log row may be saved alone.
        _rollback_quietly(conn)
        raise
    return changed == 1
