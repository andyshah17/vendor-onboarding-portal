"""Tests for app/audit.py: the plain-Python part (no MySQL needed).

vendor_changes() turns one edit into the "changes" stored in the audit
log. before = the vendor row as stored, after = the cleaned values the
edit writes, documents = what happened to each document type.
"""

from app.audit import vendor_changes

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
