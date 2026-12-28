"""
Audit log: which vendor was created, edited or deleted, when, and what
an edit changed.

Plain Python, no FastAPI, like validation.py.

    record(conn, vendor_id, "UPDATE", changes)   write one row
    vendor_changes(before, after, documents)     what an edit changed
    list_audit_log(conn, page)                   one page of the log

The "changes" of an edit is stored as JSON in the audit_log table, e.g.

    {"fields": {"phone": {"old": "9876543210", "new": "9123456789"}},
     "documents": {"PAN_CARD": "replaced"}}

File paths are never put in it: the log is for people to read, and
paths are an internal detail (files are served by document id only).

This file does not import app/vendors.py; vendors.py imports this one.
(The other way round as well would be a circular import.)
"""

from __future__ import annotations

import json
import math
from datetime import datetime
from typing import Any

AUDIT_PAGE_SIZE = 20


def record(
    conn,
    vendor_id: int,
    action: str,
    changes: dict[str, Any] | None = None,
    changed_by: str | None = None,
) -> None:
    """Add one row to audit_log. Does NOT commit.

    The caller writes this inside the same transaction as the change
    itself and commits both together. So a change that is rolled back
    leaves no log row, and a retried change (deadlock) logs only once.

    action:     "CREATE", "UPDATE" or "DELETE" (the column is an ENUM).
    changed_by: the signed-in admin's username (the API passes it).
                None leaves it to the database default, "admin", for
                callers with no login, such as older tests.
    """
    changes_json = None if changes is None else json.dumps(changes)
    with conn.cursor() as cur:
        if changed_by is None:
            cur.execute(
                "INSERT INTO audit_log (vendor_id, action, changes) VALUES (%s, %s, %s)",
                (vendor_id, action, changes_json),
            )
        else:
            cur.execute(
                "INSERT INTO audit_log (vendor_id, action, changes, changed_by)"
                " VALUES (%s, %s, %s, %s)",
                (vendor_id, action, changes_json, changed_by),
            )


def vendor_changes(
    before: dict[str, Any], after: dict[str, Any], documents: dict[str, str]
) -> dict[str, Any] | None:
    """What one edit changed, or None if it changed nothing.

    before:    the vendor as stored before the edit (may hold more
               columns than the form; those are ignored).
    after:     the cleaned form values the edit writes, i.e. exactly the
               fields validate_vendor returns. Its keys decide which
               fields are compared.
    documents: document type -> "added", "replaced" or "removed", only
               for the types this edit touched.

    Values are compared as stored. So a phone typed as "+91 98765 43210"
    over a stored "9876543210" is no change, but an email changed only
    in case is one: the stored text differs. A missing GST number is
    None, which becomes null in JSON. Empty keys are left out.
    """
    fields = {
        column: {"old": before[column], "new": new}
        for column, new in after.items()
        if before[column] != new
    }
    changes: dict[str, Any] = {}
    if fields:
        changes["fields"] = fields
    if documents:
        changes["documents"] = dict(documents)
    return changes or None


def list_audit_log(conn, page: int) -> dict[str, Any]:
    """One page of the audit log, newest first.

    page: already checked (a whole number of 1 or more), the same check
          as the vendor list's page.

    Returns the same shape as the vendor list:
        {"items": [...], "page", "page_size", "total", "total_pages"}.
    A page past the end gives items [] (not an error).

    Rows of soft-deleted vendors are included on purpose: their history
    (created, edited, deleted) must stay visible. That is why the JOIN
    does not filter on is_deleted. Each item says only which vendor and
    what happened: never file_path, is_deleted or deleted_at.

    Order: changed_at DESC, then id DESC. changed_at has whole seconds,
    so rows from the same second need the id for a stable order (the
    same reason as in list_vendors).
    """
    with conn.cursor() as cur:
        cur.execute("SELECT COUNT(*) AS n FROM audit_log")
        total = cur.fetchone()["n"]
        offset = (page - 1) * AUDIT_PAGE_SIZE
        rows: list[dict[str, Any]] = []
        # Past the end: skip the query (also keeps a huge page number
        # from becoming an OFFSET too big for MySQL).
        if offset < total:
            cur.execute(
                "SELECT a.id, a.vendor_id, v.name AS vendor_name, a.action,"
                " a.changed_by, a.changed_at, a.changes"
                " FROM audit_log a JOIN vendors v ON v.id = a.vendor_id"
                " ORDER BY a.changed_at DESC, a.id DESC"
                " LIMIT %s OFFSET %s",
                (AUDIT_PAGE_SIZE, offset),
            )
            rows = cur.fetchall()
    # End the read transaction so the connection holds no snapshot.
    conn.rollback()

    return {
        "items": [_audit_item(row) for row in rows],
        "page": page,
        "page_size": AUDIT_PAGE_SIZE,
        "total": total,
        "total_pages": math.ceil(total / AUDIT_PAGE_SIZE),
    }


def _audit_item(row: dict[str, Any]) -> dict[str, Any]:
    """One row, JSON-ready: the date as ISO text (like the API's other
    dates) and changes as an object (MySQL hands JSON back as text)."""
    item = dict(row)
    if isinstance(item["changed_at"], datetime):
        item["changed_at"] = item["changed_at"].isoformat()
    if item["changes"] is not None:
        item["changes"] = json.loads(item["changes"])
    return item
