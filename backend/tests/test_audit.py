"""Tests for app/audit.py: the plain-Python part (no MySQL needed).

vendor_changes() turns one edit into the "changes" stored in the audit
log. before = the vendor row as stored, after = the cleaned values the
edit writes, documents = what happened to each document type.
"""

import re

from app.audit import vendor_changes
from app.config import BACKEND_DIR

# A stored vendor (the cleaned form validate_vendor gives).
STORED = {
    "name": "Acme Traders",
    "email": "Accounts@Acme.example",
    "phone": "9876543210",
    "pan_number": "ABCDE1234F",
    "gst_number": None,
    "category": "IT",
    "address": "12 MG Road",
    "city": "Pune",
    "pincode": "411001",
    "status": "Active",
}


def edited(**fields):
    """STORED with some fields changed."""
    return {**STORED, **fields}


def test_no_field_and_no_document_change_gives_none():
    assert vendor_changes(STORED, dict(STORED), {}) is None


def test_only_changed_fields_are_listed_with_old_and_new():
    changes = vendor_changes(STORED, edited(phone="9123456789", city="Mumbai"), {})
    assert changes == {
        "fields": {
            "phone": {"old": "9876543210", "new": "9123456789"},
            "city": {"old": "Pune", "new": "Mumbai"},
        }
    }


def test_email_changed_only_in_case_is_a_change():
    # The stored text differs, so the log shows it, even though MySQL
    # treats the two as the same email for uniqueness.
    changes = vendor_changes(STORED, edited(email="accounts@acme.example"), {})
    assert changes == {
        "fields": {
            "email": {"old": "Accounts@Acme.example", "new": "accounts@acme.example"}
        }
    }


def test_gst_added_shows_null_as_old_value():
    changes = vendor_changes(
        STORED, edited(gst_number="27ABCDE1234F1Z5"), {"GST_CERTIFICATE": "added"}
    )
    assert changes == {
        "fields": {"gst_number": {"old": None, "new": "27ABCDE1234F1Z5"}},
        "documents": {"GST_CERTIFICATE": "added"},
    }


def test_gst_cleared_shows_null_as_new_value():
    before = edited(gst_number="27ABCDE1234F1Z5")
    changes = vendor_changes(before, STORED, {"GST_CERTIFICATE": "removed"})
    assert changes == {
        "fields": {"gst_number": {"old": "27ABCDE1234F1Z5", "new": None}},
        "documents": {"GST_CERTIFICATE": "removed"},
    }


def test_document_change_alone_has_no_fields_key():
    changes = vendor_changes(STORED, dict(STORED), {"PAN_CARD": "replaced"})
    assert changes == {"documents": {"PAN_CARD": "replaced"}}


def test_columns_outside_the_form_are_ignored():
    # e.g. a before row that also carries id or updated_at.
    before = {**STORED, "id": 7, "updated_at": "2026-12-24T10:00:00"}
    assert vendor_changes(before, dict(STORED), {}) is None


# ---------------------------------------------------------------------------
# add_audit_log.sql must create the same table as schema.sql
# ---------------------------------------------------------------------------

def audit_table_definition(sql: str) -> str:
    """The CREATE TABLE audit_log statement, without comments, without
    "IF NOT EXISTS" and with every run of spaces/newlines made one space,
    so only a real difference in the columns or keys counts."""
    without_comments = re.sub(r"--(?=\s|$).*$", "", sql, flags=re.MULTILINE)
    found = re.search(r"CREATE TABLE (IF NOT EXISTS )?audit_log\b.*?;", without_comments,
                      flags=re.DOTALL)
    assert found, "no CREATE TABLE audit_log found"
    text = found.group(0).replace("IF NOT EXISTS ", "")
    return " ".join(text.split())


def test_add_audit_log_sql_creates_the_same_table_as_schema_sql():
    schema = (BACKEND_DIR / "schema.sql").read_text(encoding="utf-8")
    add_file = (BACKEND_DIR / "add_audit_log.sql").read_text(encoding="utf-8")
    assert audit_table_definition(add_file) == audit_table_definition(schema)


def test_add_audit_log_sql_drops_nothing():
    add_file = (BACKEND_DIR / "add_audit_log.sql").read_text(encoding="utf-8")
    without_comments = re.sub(r"--(?=\s|$).*$", "", add_file, flags=re.MULTILINE)
    assert "DROP" not in without_comments.upper()


def test_audit_table_definition_ignores_only_comments_spaces_and_if_not_exists():
    # Guards the test above: layout may differ, a real change may not.
    plain = "CREATE TABLE audit_log (\n  id INT -- a comment\n);"
    same = "CREATE TABLE IF NOT EXISTS audit_log (\n    id INT\n);"
    changed = "CREATE TABLE IF NOT EXISTS audit_log (\n  id BIGINT\n);"
    assert audit_table_definition(plain) == audit_table_definition(same)
    assert audit_table_definition(plain) != audit_table_definition(changed)
