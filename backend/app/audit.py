"""
Audit log: who changed which vendor, when, and what changed.

Plain Python, no FastAPI, like validation.py.

This file holds the part that needs no database: working out what an
edit changed. The "changes" it returns is stored as JSON in the
audit_log table, for example:

    {"fields": {"phone": {"old": "9876543210", "new": "9123456789"}},
     "documents": {"PAN_CARD": "replaced"}}

File paths are never put in it: the log is for people to read, and
paths are an internal detail (files are served by document id only).
"""

from __future__ import annotations

from typing import Any

from app.vendors import VENDOR_COLUMNS


def vendor_changes(
    before: dict[str, Any], after: dict[str, Any], documents: dict[str, str]
) -> dict[str, Any] | None:
    """What one edit changed, or None if it changed nothing.

    before:    the vendor as stored before the edit.
    after:     the cleaned values the edit writes.
    documents: document type -> "added", "replaced" or "removed", only
               for the types this edit touched.

    Only the form fields (VENDOR_COLUMNS) are compared, as stored. So a
    phone typed as "+91 98765 43210" over a stored "9876543210" is no
    change, but an email changed only in case is one: the stored text
    differs. A missing GST number is None, which becomes null in JSON.
    Empty keys are left out.
    """
    fields = {
        column: {"old": before[column], "new": after[column]}
        for column in VENDOR_COLUMNS
        if before[column] != after[column]
    }
    changes: dict[str, Any] = {}
    if fields:
        changes["fields"] = fields
    if documents:
        changes["documents"] = dict(documents)
    return changes or None
